const crypto = require('node:crypto');

function periodOf(doc) {
    const cnpj = String(doc.cnpj || doc.emitenteCnpj || doc.cnpjEmitente || '').replace(/[.\/\-\s]/g, '');
    const date = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?:$|T| )/.exec(doc.emissao || '');
    if (!/^\d{14}$/.test(cnpj) || /^0+$/.test(cnpj) || !date) return null;
    const day = date[0].slice(0, 10);
    const parsed = new Date(day);
    if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== day) return null;
    return { cnpj, period: day.slice(0, 7), name: doc.emitente || cnpj };
}

module.exports = function companyArchive(app, { auth, canValidate, audit, store }) {
    const read = store.db.prepare('SELECT valor_json FROM configuracoes WHERE chave=?');
    const add = store.db.prepare('INSERT OR IGNORE INTO configuracoes(chave,valor_json) VALUES (?,?)');
    const link = store.db.prepare(
        'INSERT INTO configuracoes(chave,valor_json) VALUES (?,?) ON CONFLICT(chave) DO UPDATE SET valor_json=excluded.valor_json'
    );
    const records = store.db.prepare(
        'SELECT id,data,relatorio,registro_json FROM validacoes ORDER BY data DESC,id'
    );
    const manualLinks = store.db.prepare(
        "SELECT chave,valor_json FROM configuracoes WHERE chave GLOB 'empresa:vinculo:*'"
    );
    const blobKey = hash => 'empresa:arquivo:' + hash;
    const reviewKey = id => 'empresa:vinculo:' + id;
    const reportKey = (cnpj, period) => cnpj + ':' + period;
    function archive(record, xmls, report, reportText) {
        const entries = [...xmls];
        if (report) {
            const digest = crypto.createHash('sha256').update(report.buffer).digest('hex');
            let automatic = [];
            const paired = record.results.filter(
                row => row.linhaRelatorio != null && row.valorRelatorio != null
            );
            const ids = new Set(
                paired.map(doc => {
                    const location = periodOf(doc);
                    return location && reportKey(location.cnpj, location.period);
                })
            );
            const explicit = [...reportText.matchAll(/\bcnpj\s*[:;=]?\s*([\d.\/\-]{14,18})(?!\d)/gi)].map(
                match => match[1].replace(/\D/g, '')
            );
            if (
                ids.size === 1 &&
                !ids.has(null) &&
                paired.length === record.resumo.linhasRelatorio &&
                paired.length > 0 &&
                new Set(explicit).size === 1 &&
                [...ids][0].startsWith(explicit[0] + ':')
            )
                automatic = [...ids];
            record.arquivoRelatorio = { digest, automatic };
            entries.push([digest, report.buffer]);
        }
        const previousLink = record.comparison && read.get(reviewKey(record.comparison.id));
        store.putValidation(record, () => {
            if (record.arquivoRelatorio && previousLink)
                link.run(reviewKey(record.id), previousLink.valor_json);
            for (const [hash, buffer] of entries) add.run(blobKey(hash), buffer);
        });
    }
    function catalog(cnpj, period) {
        const companies = new Map();
        const periods = new Map();
        const reports = new Map();
        const selected = { xmls: [], reports: [], history: [], pending: [] };
        const xmls = new Map();
        const pending = [];
        const seenReportBatches = new Set();
        const overrides = new Map(manualLinks.all().map(row => [row.chave, JSON.parse(row.valor_json)]));
        for (const row of records.iterate()) {
            const record = JSON.parse(row.registro_json);
            let inPeriod = false;
            let issues = 0;
            for (const doc of record.results || []) {
                const place = periodOf(doc);
                if (!place) continue;
                if (!companies.has(place.cnpj)) companies.set(place.cnpj, place.name);
                const id = reportKey(place.cnpj, place.period);
                if (!periods.has(id)) periods.set(id, { cnpj: place.cnpj, period: place.period });
                if (place.cnpj !== cnpj || place.period !== period) continue;
                inPeriod = true;
                if (['FALTANTE', 'DIVERGENTE', 'CONFERIR'].includes(doc.status)) issues++;
                const identity = doc.chave || doc.hash || row.id + ':' + doc.numero + ':' + doc.serie;
                const available = doc.arquivado === true;
                const existing = xmls.get(identity);
                if (!existing || (!existing.available && available))
                    xmls.set(identity, {
                        chave: doc.chave,
                        numero: doc.numero,
                        serie: doc.serie,
                        emissao: doc.emissao,
                        situacao: doc.situacao,
                        arquivo: doc.arquivo,
                        hash: doc.hash,
                        available,
                    });
            }
            if (inPeriod)
                selected.history.push({
                    id: row.id,
                    data: row.data,
                    relatorio: row.relatorio,
                    issues,
                    lote: record.resumo?.loteOriginal || row.id,
                    replayable: !!record.batch,
                    conciliado: record.reportProcessed === true,
                });
            if (row.relatorio) {
                const batch = record.resumo?.loteOriginal || row.id;
                const isLatest = !seenReportBatches.has(batch);
                seenReportBatches.add(batch);
                const source = record.arquivoRelatorio;
                const descriptor = {
                    id: row.id,
                    data: row.data,
                    arquivo: row.relatorio,
                    available: !!source,
                };
                if (!source && inPeriod && !overrides.has(reviewKey(row.id))) {
                    selected.reports.push({ ...descriptor, historical: true });
                    continue;
                }
                const targets = overrides.get(reviewKey(row.id)) || source?.automatic || [];
                if (!targets.length && isLatest) {
                    pending.push(descriptor);
                    if (inPeriod) selected.pending.push(descriptor);
                }
                if (targets.includes(reportKey(cnpj, period)) && !reports.has(source?.digest || row.id))
                    reports.set(source?.digest || row.id, descriptor);
            }
        }
        selected.xmls = [...xmls.values()];
        selected.reports.push(...reports.values());
        return {
            companies: [...companies].map(([cnpj, name]) => ({ cnpj, name })),
            periods: [...periods.values()],
            pending,
            selected,
        };
    }

    app.get('/api/empresas', auth, (req, res) => res.json(catalog()));
    app.get('/api/empresas/:cnpj/:period', auth, (req, res) =>
        res.json(catalog(req.params.cnpj, req.params.period).selected)
    );
    app.post('/api/empresas/relatorio/:id', auth, canValidate, (req, res) => {
        const record = store.getValidation(req.params.id);
        if (!record?.relatorio) return res.status(404).json({ error: 'Relatório não encontrado.' });
        const requested = req.body?.periodos;
        const known = new Set(catalog().periods.map(p => reportKey(p.cnpj, p.period)));
        if (
            !Array.isArray(requested) ||
            !requested.length ||
            requested.length > 120 ||
            requested.some(x => !known.has(x))
        )
            return res.status(400).json({ error: 'Selecione períodos existentes.' });
        const targets = [...new Set(requested)];
        store.transaction(() => {
            link.run(reviewKey(record.id), JSON.stringify(targets));
            audit('COMPANY_REPORT_LINKED', req, { id: record.id, periodos: targets });
        });
        res.json({ ok: true });
    });
    function send(res, hash, name) {
        const file = /^[a-f0-9]{64}$/i.test(hash || '') && read.get(blobKey(hash));
        if (!file) return res.status(404).json({ error: 'Arquivo original indisponível.' });
        res.attachment(name).type('application/octet-stream').send(Buffer.from(file.valor_json));
    }
    app.get('/api/empresa-arquivo/xml/:hash', auth, (req, res) =>
        send(res, req.params.hash, 'NFe-' + req.params.hash.slice(0, 12) + '.xml')
    );
    app.get('/api/empresa-arquivo/relatorio/:id', auth, (req, res) => {
        const record = store.getValidation(req.params.id);
        return send(res, record?.arquivoRelatorio?.digest, record?.relatorio || 'relatorio');
    });
    function readBatch(record) {
        if (!record.batch?.xmls?.length) return null;
        const load = ({ digest, originalname }) => {
            const file = read.get(blobKey(digest));
            return file && { originalname, buffer: Buffer.from(file.valor_json) };
        };
        const xmls = record.batch.xmls.map(load);
        const report = record.batch.report.map(load);
        return [...xmls, ...report].every(Boolean) ? { xmls, report } : null;
    }
    return { archive, readBatch };
};
