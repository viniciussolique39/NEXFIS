// Indicadores históricos a partir do SQLite.
function cumulativeStats(store) {
    const totals = {
        total: 0,
        ok: 0,
        processadosSemConciliacao: 0,
        faltantes: 0,
        inconsistencias: 0,
        divergentes: 0,
        conferir: 0,
        canceladas: 0,
        linhasSemXml: 0,
        validacoes: 0,
        ultimaValidacao: null,
    };
    const history = store.history();
    const counted = new Set();
    for (const record of history) {
        const s = record.resumo || {};
        const batch = s.loteOriginal || record.id;
        if (counted.has(batch)) continue;
        counted.add(batch);
        const positive = v => Math.max(0, Number.isFinite(Number(v)) ? Number(v) : 0);
        totals.total += positive(s.total);
        if (s.conciliacaoRealizada === true) totals.ok += positive(s.conformesConciliados ?? s.ok);
        else totals.processadosSemConciliacao += positive(s.xmlsValidadosSemConciliacao ?? s.ok);
        totals.faltantes += positive(s.faltantes);
        totals.inconsistencias += positive(s.divergentes) + positive(s.conferir) + positive(s.erros);
        totals.divergentes += positive(s.divergentes);
        totals.conferir += positive(s.conferir) + positive(s.erros);
        totals.canceladas += positive(s.canceladas);
        totals.linhasSemXml += positive(s.linhasSemXml);
        totals.validacoes++;
        // O histórico vem do mais recente para o mais antigo.
        if (!totals.ultimaValidacao) totals.ultimaValidacao = record.data || null;
    }
    return totals;
}
module.exports = { cumulativeStats };
