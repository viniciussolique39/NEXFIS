'use strict';
// Painel da visão geral: período escolhido (30 dias, 3 meses...) e a lista de notas por trás
// de cada número (conformes, para revisar, faltantes...).
const { cumulativeStats } = require('./cumulative-stats');

const DAY = 24 * 60 * 60 * 1000;
const PERIODS = new Set([30, 90, 365]);
const CATEGORIES = {
    ok: { nome: 'Conformes', status: ['OK'] },
    semRelatorio: { nome: 'Validadas sem relatório', status: ['VALIDADO'] },
    revisar: { nome: 'Para revisar', status: ['DIVERGENTE', 'CONFERIR'], erros: true },
    faltantes: { nome: 'Faltantes no relatório', status: ['FALTANTE'] },
    canceladas: { nome: 'Canceladas', status: ['CANCELADA'] },
    linhasSemXml: { nome: 'Linhas sem XML', linhas: true },
};

// ?dias=30|90|365 -> intervalo; qualquer outro valor = todo o histórico.
function periodFrom(query, now = Date.now()) {
    const days = Number(query?.dias);
    if (!PERIODS.has(days)) return null;
    return { dias: days, desde: now - days * DAY, ate: now };
}

const inRange = (record, range) => {
    if (!range) return true;
    const time = Date.parse(record.data);
    return time >= range.desde && time < range.ate;
};

// Uma conferência por lote: a revalidação do mesmo lote substitui a anterior (igual aos totais).
function latestBatches(store, range) {
    const seen = new Set();
    const list = [];
    for (const record of store.history()) {
        const batch = record.resumo?.loteOriginal || record.id;
        if (seen.has(batch)) continue;
        seen.add(batch);
        if (inRange(record, range)) list.push(record);
    }
    return list;
}

function statsFor(store, range) {
    return cumulativeStats({ history: () => latestBatches(store, range) });
}

const text = value => String(value ?? '');
const matches = (item, q) =>
    !q ||
    [item.numero, item.serie, item.emitente, item.cnpj, item.chave, item.motivo, item.arquivo]
        .map(text)
        .join(' ')
        .toLowerCase()
        .includes(q);

function details(store, category, range, q, limit) {
    const def = CATEGORIES[category];
    const itens = [];
    let total = 0;
    for (const summary of latestBatches(store, range)) {
        const record = store.getValidation(summary.id);
        if (!record) continue;
        const base = { validacao: record.id, data: record.data, relatorio: record.relatorio || null };
        const candidates = [];
        if (def.status)
            for (const doc of record.results || [])
                if (def.status.includes(doc.status))
                    candidates.push({
                        ...base,
                        tipo: 'nota',
                        numero: doc.numero ?? null,
                        serie: doc.serie ?? null,
                        emitente: doc.emitente ?? null,
                        cnpj: doc.cnpj ?? null,
                        chave: doc.chave ?? null,
                        valor: typeof doc.valor === 'number' ? doc.valor : null,
                        valorRelatorio: typeof doc.valorRelatorio === 'number' ? doc.valorRelatorio : null,
                        status: doc.status,
                        motivo: (doc.observacoes || []).slice(0, 2).join(' · ') || null,
                    });
        if (def.erros)
            for (const error of record.errors || [])
                candidates.push({
                    ...base,
                    tipo: 'erro',
                    arquivo: error.arquivo ?? null,
                    status: 'ERRO',
                    motivo: error.erro ?? null,
                });
        if (def.linhas)
            for (const row of record.linhasSemXml || [])
                candidates.push({
                    ...base,
                    tipo: 'linha',
                    numero: row.numero ?? null,
                    serie: row.serie ?? null,
                    valor: typeof row.valor === 'number' ? row.valor : null,
                    linha: row.linha ?? null,
                    status: 'SEM_XML',
                    motivo: 'Linha do relatório sem o XML da nota',
                });
        for (const item of candidates) {
            if (!matches(item, q)) continue;
            total++;
            if (itens.length < limit) itens.push(item);
        }
    }
    return { categoria: category, nome: def.nome, total, mostrando: itens.length, itens };
}

module.exports = function registerOverview(app, { auth, store, criticalLog }) {
    app.get('/api/stats/periodo', auth, (req, res) => {
        try {
            res.set('Cache-Control', 'no-store');
            const range = periodFrom(req.query);
            const atual = statsFor(store, range);
            // Período anterior do mesmo tamanho, para comparar ("vs. 30 dias anteriores").
            const anterior = range
                ? statsFor(store, { desde: range.desde - range.dias * DAY, ate: range.desde })
                : null;
            res.json({ dias: range?.dias || null, atual, anterior });
        } catch (error) {
            criticalLog?.('OVERVIEW_PERIOD', error);
            res.status(500).json({ error: 'Não foi possível calcular os indicadores do período.' });
        }
    });

    app.get('/api/stats/notas', auth, (req, res) => {
        const category = String(req.query.categoria || '');
        if (!Object.hasOwn(CATEGORIES, category))
            return res.status(400).json({ error: 'Categoria desconhecida.' });
        try {
            res.set('Cache-Control', 'no-store');
            const q = String(req.query.q || '')
                .trim()
                .toLowerCase()
                .slice(0, 80);
            const limit = Math.min(500, Math.max(1, Number.parseInt(req.query.limite, 10) || 200));
            res.json(details(store, category, periodFrom(req.query), q, limit));
        } catch (error) {
            criticalLog?.('OVERVIEW_DETAILS', error);
            res.status(500).json({ error: 'Não foi possível listar as notas.' });
        }
    });
};

module.exports.periodFrom = periodFrom;
