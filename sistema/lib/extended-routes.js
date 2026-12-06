// Extensões locais: consulta, exportação e integridade; não altera dados fiscais.
const AdmZip = require('adm-zip');
const { localDay } = require('./dates');
const idOK = id => /^[a-f0-9-]{36}$/i.test(String(id || ''));
const load = (store, id) => {
    const r = store.getValidation(id);
    if (!r) throw Error('Validação não encontrada');
    return r;
};
const safeCsv = v => {
    const s = String(v ?? '');
    const protectedValue = /^[=+@\-\t\r]/.test(s) ? "'" + s : s;
    return '"' + protectedValue.replace(/"/g, '""') + '"';
};
const fields = [
    ['numero', 'Número'],
    ['serie', 'Série'],
    ['modelo', 'Modelo'],
    ['chave', 'Chave de acesso'],
    ['situacao', 'Situação fiscal'],
    ['status', 'Resultado'],
    ['valor', 'Valor XML'],
    ['valorRelatorio', 'Valor relatório'],
    ['emitente', 'Emitente'],
    ['conciliacao', 'Conciliação'],
    ['observacoes', 'Observações'],
];
const filtered = (rows, q) => {
    const term = String(q.search || '')
        .trim()
        .toLocaleLowerCase('pt-BR')
        .slice(0, 120);
    const status = String(q.status || '').toUpperCase();
    return rows.filter(
        r =>
            (!status ||
                status === String(r.status || '').toUpperCase() ||
                (status === 'VALIDADO' && r.status === 'OK')) &&
            (!term ||
                [
                    r.numero,
                    r.serie,
                    r.modelo,
                    r.chave,
                    r.emitente,
                    r.situacao,
                    r.emitenteCnpj,
                    r.cnpjEmitente,
                    r.cnpj,
                    (r.observacoes || []).join('; '),
                ].some(v =>
                    String(v || '')
                        .toLocaleLowerCase('pt-BR')
                        .includes(term)
                ))
    );
};
function xlsx(values, name) {
    const zip = new AdmZip();
    const esc = x =>
        String(x ?? '')
            .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    const letters = n => {
        let v = '';
        for (n++; n; n = Math.floor((n - 1) / 26)) v = String.fromCharCode(65 + ((n - 1) % 26)) + v;
        return v;
    };
    const sheet =
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
        values
            .map(
                (row, i) =>
                    '<row r="' +
                    (i + 1) +
                    '">' +
                    row
                        .map((v, j) =>
                            typeof v === 'number' && Number.isFinite(v)
                                ? '<c r="' + letters(j) + (i + 1) + '"><v>' + v + '</v></c>'
                                : '<c r="' +
                                  letters(j) +
                                  (i + 1) +
                                  '" t="inlineStr"><is><t>' +
                                  esc(v) +
                                  '</t></is></c>'
                        )
                        .join('') +
                    '</row>'
            )
            .join('') +
        '</sheetData></worksheet>';
    zip.addFile(
        '[Content_Types].xml',
        Buffer.from(
            '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'
        )
    );
    zip.addFile(
        '_rels/.rels',
        Buffer.from(
            '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'
        )
    );
    zip.addFile(
        'xl/workbook.xml',
        Buffer.from(
            '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="' +
                esc(name) +
                '" sheetId="1" r:id="rId1"/></sheets></workbook>'
        )
    );
    zip.addFile(
        'xl/_rels/workbook.xml.rels',
        Buffer.from(
            '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'
        )
    );
    zip.addFile('xl/worksheets/sheet1.xml', Buffer.from(sheet));
    return zip.toBuffer();
}
module.exports = (app, { auth, admin, canValidate, audit, store }) => {
    require('./difference-review')(app, { auth, canValidate, audit, store, xlsx });
    app.get('/api/search/history', auth, (req, res) => {
        try {
            const all = store.history();
            const q = String(req.query.q || '')
                .toLowerCase()
                .slice(0, 120);
            const date = String(req.query.date || '').trim();
            const dateParts = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(date);
            if (date && !dateParts) return res.status(400).json({ error: 'Data inválida: use DD/MM/AAAA' });
            const isoDate = dateParts ? `${dateParts[3]}-${dateParts[2]}-${dateParts[1]}` : '';
            if (isoDate && !Number.isFinite(Date.parse(isoDate + 'T12:00:00Z')))
                return res.status(400).json({ error: 'Data inválida' });
            const filteredRecords = all.filter(
                r =>
                    (!q ||
                        String(r.relatorio || '')
                            .toLowerCase()
                            .includes(q)) &&
                    (!isoDate || localDay(r.data) === isoDate)
            );
            const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
            const offset = Math.max(0, Number(req.query.offset) || 0);
            res.json({ total: filteredRecords.length, items: filteredRecords.slice(offset, offset + limit) });
        } catch (e) {
            res.status(500).json({ error: 'Falha ao pesquisar histórico' });
        }
    });
    app.get('/api/history/:id/documents', auth, (req, res) => {
        try {
            if (!idOK(req.params.id)) return res.status(400).json({ error: 'ID inválido' });
            const v = load(store, req.params.id);
            const rows = filtered(v.results || [], req.query);
            const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
            const offset = Math.max(0, Number(req.query.offset) || 0);
            res.json({
                total: rows.length,
                items: rows.slice(offset, offset + limit),
                reportProcessed: !!v.reportProcessed,
            });
        } catch (e) {
            res.status(404).json({ error: 'Validação indisponível' });
        }
    });
    app.get('/api/history/:id/export.:format', auth, (req, res) => {
        try {
            const { id, format } = req.params;
            if (!idOK(id) || !['csv', 'xlsx'].includes(format))
                return res.status(400).json({ error: 'Exportação inválida' });
            const v = load(store, id);
            const rows = filtered(v.results || [], req.query);
            const values = [
                fields.map(x => x[1]),
                ...rows.map(r =>
                    fields.map(([key]) =>
                        key === 'observacoes'
                            ? Array.isArray(r.observacoes)
                                ? r.observacoes.join('; ')
                                : String(r.observacoes || '')
                            : key === 'conciliacao'
                              ? r.conciliacao?.resultado ||
                                (v.reportProcessed ? 'INDEFINIDA' : 'NAO_REALIZADA')
                              : (r[key] ?? '')
                    )
                ),
            ];
            let buffer;
            if (format === 'csv') {
                buffer = Buffer.from(
                    '\uFEFF' + values.map(row => row.map(safeCsv).join(';')).join('\r\n'),
                    'utf8'
                );
                res.type('text/csv; charset=utf-8');
            } else {
                const buffer = xlsx(values, 'Auditoria');
                audit('EXPORT_XLSX', req, { id, count: rows.length });
                res.setHeader(
                    'Content-Type',
                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                );
                res.setHeader(
                    'Content-Disposition',
                    `attachment; filename="Auditoria_${id.slice(0, 8)}.xlsx"`
                );
                return res.send(buffer);
            }
            audit('EXPORT_CSV', req, { id, count: rows.length });
            res.setHeader('Content-Disposition', `attachment; filename="Auditoria_${id.slice(0, 8)}.csv"`);
            res.send(buffer);
        } catch (e) {
            res.status(404).json({ error: 'Não foi possível exportar a validação' });
        }
    });
    app.get('/api/admin/integrity', auth, admin, (req, res) => {
        try {
            const records = store.history();
            let valid = 0;
            const invalid = [];
            for (const r of records) {
                try {
                    const detail = store.getValidation(r.id);
                    if (!detail || detail.id !== r.id) throw Error('Identificador inconsistente');
                    valid++;
                } catch {
                    invalid.push(r.id);
                }
            }
            audit('INTEGRITY_CHECK', req, { valid, invalid: invalid.length });
            res.json({
                valid,
                invalid,
                checked: records.length,
                notice: 'Verificação de estrutura; não comprova autenticidade fiscal nem integridade histórica sem hash externo.',
            });
        } catch {
            res.status(500).json({ error: 'Falha na verificação' });
        }
    });
};
