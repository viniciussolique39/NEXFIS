const cents = value => Math.round(Number(value ?? 0) * 100);

function contributions(record, reviews) {
    const items = [];
    const add = (document, fromReport, reason, delta) =>
        items.push({
            numero: document.numero,
            serie: document.serie,
            linha: fromReport?.linha,
            xml: fromReport?.xml ?? null,
            report: fromReport?.report ?? null,
            motivo: reason,
            centavos: delta,
            hash: document.hash,
        });
    let total = -cents(record.resumo?.valorTotalRelatorio);
    for (const doc of record.results || []) {
        if (doc.homologacao) continue;
        const xml = cents(doc.valor);
        total += xml;
        const review = reviews[doc.hash];
        const candidate = review && doc.linhasCandidatas?.find(row => row.linha === review.linha);
        const report = candidate?.valor ?? doc.valorRelatorio;
        const delta = xml - cents(report);
        if (!review && !delta && ['OK', 'VALIDADO'].includes(doc.status)) continue;
        const reason = candidate
            ? 'Vínculo manual · ' + review.justificativa
            : (doc.observacoes || []).join(' · ') ||
              (report == null ? 'XML sem linha vinculada' : doc.status);
        add(doc, { xml: doc.valor, report, linha: candidate?.linha ?? doc.linhaRelatorio }, reason, delta);
    }
    for (const row of record.linhasSemXml || []) {
        add(row, { report: row.valor, linha: row.linha }, 'Linha do relatório sem XML', -cents(row.valor));
    }
    const remaining = total - items.reduce((sum, row) => sum + row.centavos, 0);
    if (remaining) add({}, {}, 'Saldo sem atribuição segura', remaining);
    return { total, items: items.sort((a, b) => Math.abs(b.centavos) - Math.abs(a.centavos)), reviews };
}

module.exports = (app, { auth, canValidate, audit, store, xlsx }) => {
    const route = '/api/history/:id/difference';
    const key = id => 'nexfis:review:' + id;
    const read = store.db.prepare('SELECT valor_json FROM configuracoes WHERE chave=?');
    const save = store.db.prepare(
        'INSERT INTO configuracoes(chave,valor_json) VALUES (?,?) ON CONFLICT(chave) DO UPDATE SET valor_json=excluded.valor_json'
    );
    const reviewsFor = id => JSON.parse(read.get(key(id))?.valor_json || '{}');
    function withRecord(handler) {
        return (req, res) => {
            const id = req.params.id;
            const record = store.getValidation(id);
            if (!record) return res.status(404).json({ error: 'Validação não encontrada.' });
            if (!record.reportProcessed) return res.status(409).json({ error: 'Relatório não conciliado.' });
            return handler(req, res, record);
        };
    }
    app.get(
        route,
        auth,
        withRecord((req, res, record) => res.json(contributions(record, reviewsFor(record.id))))
    );
    app.get(
        route + '.xlsx',
        auth,
        withRecord((req, res, record) => {
            const { total, items } = contributions(record, reviewsFor(record.id));
            const values = [
                ['NF', 'Série', 'Linha', 'Valor XML', 'Valor relatório', 'Diferença', 'Motivo'],
                ...items.map(x => [x.numero, x.serie, x.linha, x.xml, x.report, x.centavos / 100, x.motivo]),
                ['TOTAL', '', '', null, null, total / 100, 'XML menos relatório'],
            ];
            res.attachment('Composicao_' + record.id.slice(0, 8) + '.xlsx').send(xlsx(values, 'Composição'));
        })
    );
    app.post(
        route + '/review',
        auth,
        canValidate,
        withRecord((req, res, record) => {
            const { hash, linha, justificativa } = req.body || {};
            const reason = typeof justificativa === 'string' ? justificativa.trim() : '';
            const doc = record.results?.find(item => item.hash === hash);
            const row = doc?.linhasCandidatas?.find(item => item.linha === linha);
            if (!row || reason.length < 5 || reason.length > 500)
                return res.status(400).json({
                    error: 'Selecione uma linha candidata e informe uma justificativa de 5 a 500 caracteres.',
                });
            const review = {
                linha,
                justificativa: reason,
                data: new Date().toISOString(),
                usuario: req.auth.username,
            };
            const previous = reviewsFor(record.id);
            if (Object.entries(previous).some(([other, value]) => other !== hash && value.linha === linha))
                return res.status(409).json({ error: 'Essa linha já foi vinculada a outro XML.' });
            const reviews = { ...previous, [hash]: review };
            store.transaction(() => {
                save.run(key(record.id), JSON.stringify(reviews));
                audit('REVIEWED_REPORT_MATCH', req, {
                    id: record.id,
                    hash,
                    chave: doc.chave,
                    ...review,
                    anterior: previous[hash] || null,
                });
            });
            res.json(contributions(record, reviews));
        })
    );
};
