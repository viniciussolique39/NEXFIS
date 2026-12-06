// Relatórios fiscais em PDF: visão sintética e analítica, sem alterar o registro original.
const crypto = require('crypto');
const PDFDocument = require('pdfkit');
const { localStamp, localDateTimeBR } = require('./dates');
const brl = n => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const safe = x =>
    String(x ?? 'Não informado')
        .replace(/[\u0000-\u001f]/g, ' ')
        .slice(0, 400);
const dateBR = value => localDateTimeBR(value) || 'Não informada';
const label = s =>
    ({
        OK: 'Validado',
        VALIDADO: 'Validado',
        FALTANTE: 'Faltante',
        DIVERGENTE: 'Divergente',
        CONFERIR: 'Conferir',
        CANCELADA: 'Cancelada',
    })[s] || safe(s);

// Composição premium do relatório sintético. Não altera os cálculos da validação.
function premiumSynthetic(pdf, v, rows, allRows, sum, id, statusFilter, searchFilter) {
    const C = {
        ink: '#17212F',
        muted: '#64748B',
        orange: '#E98932',
        orangePale: '#FFF1E3',
        line: '#E2E8F0',
        bg: '#F5F7FA',
        green: '#16825D',
        red: '#C64C4C',
        white: '#FFFFFF',
    };
    const L = 43,
        R = 552,
        W = 509;
    const count = n => Number(n || 0).toLocaleString('pt-BR');
    const money = n => brl(n);
    const text = (t, x, y, w, opts = {}) =>
        pdf.text(String(t), x, y, { width: w, lineBreak: false, ...opts });
    const base = () => {
        pdf.rect(0, 0, 595, 842).fill(C.white);
        pdf.rect(0, 0, 595, 9).fill(C.orange);
    };
    const heading = (title, subtitle) => {
        pdf.font('Helvetica-Bold').fontSize(26).fillColor(C.orange);
        text('NEXFIS', L, 32, 170);
        pdf.font('Helvetica-Bold').fontSize(15).fillColor(C.ink);
        text(title, 230, 37, 322, { align: 'right' });
        pdf.font('Helvetica').fontSize(9).fillColor(C.muted);
        text(subtitle, 230, 58, 322, { align: 'right' });
        pdf.moveTo(L, 83).lineTo(R, 83).strokeColor(C.line).lineWidth(1).stroke();
    };
    const section = (title, y) => {
        pdf.roundedRect(L, y, W, 27, 6).fill(C.ink);
        pdf.rect(L, y, 5, 27).fill(C.orange);
        pdf.font('Helvetica-Bold').fontSize(11).fillColor(C.white);
        text(title, L + 16, y + 7, W - 30);
        return y + 34;
    };
    const box = (y, h) => {
        pdf.roundedRect(L, y, W, h, 7).fill(C.bg);
    };
    const field = (label, value, y) => {
        pdf.font('Helvetica').fontSize(8.6).fillColor(C.muted);
        text(label, L + 14, y, 150);
        pdf.font('Helvetica-Bold').fontSize(8.6).fillColor(C.ink);
        pdf.text(String(value), L + 164, y, { width: W - 180, height: 24, ellipsis: true });
    };
    const metric = (x, y, w, label, value, color = C.ink) => {
        pdf.font('Helvetica').fontSize(8).fillColor(C.muted);
        text(label, x + 5, y, w - 10, { align: 'center' });
        pdf.font('Helvetica-Bold').fontSize(19).fillColor(color);
        text(String(value), x + 5, y + 17, w - 10, { align: 'center' });
    };
    const lineRow = (label, value, y, bold = false) => {
        pdf.font(bold ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(9)
            .fillColor(bold ? C.ink : C.muted);
        text(label, L + 14, y, W - 175);
        pdf.font('Helvetica-Bold').fontSize(9).fillColor(C.ink);
        text(value, L + W - 167, y, 153, { align: 'right' });
        pdf.moveTo(L + 14, y + 17)
            .lineTo(R - 14, y + 17)
            .strokeColor(C.line)
            .lineWidth(0.5)
            .stroke();
    };
    base();
    heading('Auditoria sintética', 'Conferência de NF-e / NFC-e e relatórios fiscais');
    let y = 99;
    y = section('IDENTIFICAÇÃO DA CONFERÊNCIA', y);
    box(y, 105);
    field('Data e hora', dateBR(v.data), y + 12);
    field('Responsável', safe(v.usuario), y + 31);
    field('Relatório de origem', safe(v.relatorio || 'Sem relatório fiscal'), y + 50);
    field('Identificador', id, y + 69);
    field('Relatório processado', v.reportProcessed ? 'Sim' : 'Não', y + 88);
    y += 117;
    y = section('INDICADORES DA VALIDAÇÃO', y);
    box(y, 117);
    metric(L + 8, y + 12, 160, 'XMLs analisados', count(sum.total ?? allRows.length));
    metric(
        L + 174,
        y + 12,
        160,
        'Conciliação',
        v.reportProcessed ? 'Processada' : 'Não realizada',
        v.reportProcessed ? C.green : C.red
    );
    metric(L + 340, y + 12, 160, 'Validados', count(sum.ok), C.green);
    pdf.moveTo(L + 15, y + 61)
        .lineTo(R - 15, y + 61)
        .strokeColor(C.line)
        .stroke();
    const vals = [
        ['Faltantes', sum.faltantes],
        ['Divergentes', sum.divergentes],
        ['A conferir', sum.conferir],
        ['Cancelados', sum.canceladas],
        ['Erros', sum.erros],
        ['Duplicados', sum.duplicados],
        ['Sem XML', sum.linhasSemXml],
    ];
    vals.forEach(([k, n], i) => {
        const w = (W - 16) / 7,
            x = L + 8 + i * w;
        pdf.font('Helvetica').fontSize(7.2).fillColor(C.muted);
        text(k, x, y + 72, w, { align: 'center' });
        pdf.font('Helvetica-Bold')
            .fontSize(13)
            .fillColor(Number(n) ? C.red : C.ink);
        text(count(n), x, y + 88, w, { align: 'center' });
    });
    y += 129;
    y = section('CONCILIAÇÃO FINANCEIRA', y);
    box(y, 115);
    const xmlCents = allRows
        .filter(r => !r.homologacao)
        .reduce((a, r) => a + Math.round(Number(r.valor || 0) * 100), 0);
    const reportCents = Math.round(Number(sum.valorTotalRelatorio || 0) * 100);
    const matched = allRows.filter(
        r => r.valorRelatorio !== null && r.valorRelatorio !== undefined && r.metodo === 'Número + série'
    );
    const matchedDiff = matched.reduce(
        (a, r) =>
            a + Math.round(Number(r.valor || 0) * 100) - Math.round(Number(r.valorRelatorio || 0) * 100),
        0
    );
    lineRow('Total dos XMLs', money(xmlCents / 100), y + 10);
    lineRow(
        'Total do relatório fiscal',
        v.reportProcessed ? money(reportCents / 100) : 'Não comparado',
        y + 31
    );
    lineRow(
        'Diferença global',
        v.reportProcessed ? money((xmlCents - reportCents) / 100) : '—',
        y + 52,
        true
    );
    lineRow('Documentos pareados (número e série)', v.reportProcessed ? count(matched.length) : '—', y + 73);
    lineRow('Diferença dos documentos pareados', v.reportProcessed ? money(matchedDiff / 100) : '—', y + 94);
    y += 127;
    y = section('PENDÊNCIAS E OBSERVAÇÕES', y);
    box(y, 52);
    const issues = rows.filter(r => !['OK', 'VALIDADO'].includes(r.status));
    const message = v.reportWarning
        ? String(v.reportWarning)
        : issues.length
          ? `${count(issues.length)} documento(s) exigem atenção. Consulte o relatório analítico.`
          : 'Nenhuma pendência identificada entre os documentos analisados.';
    pdf.font('Helvetica')
        .fontSize(9)
        .fillColor(issues.length || v.reportWarning ? C.red : C.green)
        .text(message, L + 13, y + 11, { width: W - 26, height: 34, ellipsis: true });
    y += 64;
    y = section('INTEGRIDADE E RASTREABILIDADE', y);
    box(y, 52);
    const digest = crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
    pdf.font('Helvetica').fontSize(8).fillColor(C.muted);
    text('SHA-256 do registro de validação armazenado', L + 12, y + 8, W - 24);
    pdf.font('Courier').fontSize(7.1).fillColor(C.ink);
    text(digest, L + 12, y + 27, W - 24);
    if (statusFilter || searchFilter) {
        pdf.font('Helvetica')
            .fontSize(7)
            .fillColor(C.muted)
            .text(
                `Filtros aplicados: ${safe(statusFilter || 'Todos')} / ${safe(searchFilter || 'Sem busca')} — ${rows.length} de ${allRows.length}`,
                L,
                768,
                { width: W, lineBreak: false }
            );
    }
    pdf.font('Helvetica')
        .fontSize(7.2)
        .fillColor(C.muted)
        .text(
            'Documento gerado pelo NEXFIS. Não substitui consulta de autenticidade junto à SEFAZ.',
            L,
            779,
            { width: W, align: 'center', lineBreak: false }
        );
    pdf.moveTo(L, 794).lineTo(R, 794).strokeColor(C.line).stroke();
    // The footer sits below PDFKit's body margin, so draw it without a wrapping width.
    pdf.font('Helvetica').fontSize(8).fillColor(C.muted);
    pdf.text('© 2026 NEXFIS — Vinícius de Souza Solique. Software livre sob a licença AGPL-3.0.', L, 800, {
        lineBreak: false,
    });
    const pageLabel = 'Página 1 de 1';
    pdf.text(pageLabel, R - pdf.widthOfString(pageLabel), 800, { lineBreak: false });
}

function premiumAnalytical(pdf, v, rows, allRows, sum, id, statusFilter, searchFilter) {
    const C = {
        ink: '#17212F',
        muted: '#64748B',
        orange: '#E98932',
        line: '#E2E8F0',
        bg: '#F5F7FA',
        green: '#16825D',
        red: '#C64C4C',
        white: '#FFFFFF',
        amber: '#A66C1B',
    };
    const L = 43,
        W = 509,
        BOTTOM = 754;
    const count = n => Number(n || 0).toLocaleString('pt-BR');
    const put = (t, x, y, w, opt = {}) => pdf.text(String(t), x, y, { width: w, ...opt });
    const newPage = () => {
        pdf.addPage();
        header();
        pdf.y = 101;
    };
    const header = () => {
        pdf.rect(0, 0, 595, 8).fill(C.orange);
        pdf.font('Helvetica-Bold').fontSize(24).fillColor(C.orange);
        put('NEXFIS', L, 30, 175, { lineBreak: false });
        pdf.font('Helvetica-Bold').fontSize(14).fillColor(C.ink);
        put('Auditoria analítica', 230, 35, 322, { align: 'right', lineBreak: false });
        pdf.font('Helvetica').fontSize(8.5).fillColor(C.muted);
        put('Conferência de NF-e / NFC-e e relatórios fiscais', 210, 56, 342, {
            align: 'right',
            lineBreak: false,
        });
        pdf.moveTo(L, 82)
            .lineTo(L + W, 82)
            .strokeColor(C.line)
            .stroke();
    };
    const ensure = h => {
        if (pdf.y + h > BOTTOM) newPage();
    };
    const section = t => {
        ensure(45);
        const y = pdf.y + 7;
        pdf.roundedRect(L, y, W, 27, 5).fill(C.ink);
        pdf.rect(L, y, 5, 27).fill(C.orange);
        pdf.font('Helvetica-Bold').fontSize(10.5).fillColor(C.white);
        put(t.toUpperCase(), L + 14, y + 7, W - 25, { lineBreak: false });
        pdf.y = y + 35;
    };
    const info = (name, value) => {
        ensure(24);
        const y = pdf.y;
        pdf.font('Helvetica').fontSize(8.6).fillColor(C.muted);
        put(name, L + 11, y + 3, 160, { lineBreak: false });
        pdf.font('Helvetica-Bold').fontSize(8.6).fillColor(C.ink);
        put(String(value), L + 172, y + 3, W - 184, { height: 19, ellipsis: true });
        pdf.moveTo(L + 10, y + 22)
            .lineTo(L + W - 10, y + 22)
            .strokeColor(C.line)
            .lineWidth(0.4)
            .stroke();
        pdf.y = y + 25;
    };
    const note = (message, color = C.muted) => {
        const h = Math.max(26, pdf.heightOfString(String(message), { width: W - 26 }) + 17);
        ensure(h + 5);
        const y = pdf.y;
        pdf.roundedRect(L, y, W, h, 5).fill(C.bg);
        pdf.font('Helvetica').fontSize(8.5).fillColor(color);
        put(message, L + 12, y + 8, W - 24);
        pdf.y = y + h + 7;
    };
    header();
    pdf.y = 97;
    section('Identificação da conferência');
    info('Data e hora', dateBR(v.data));
    info('Responsável', safe(v.usuario));
    info('Relatório de origem', safe(v.relatorio || 'Sem relatório fiscal'));
    info('Identificador', id);
    info('Relatório processado', v.reportProcessed ? 'Sim' : 'Não');
    if (statusFilter || searchFilter)
        note(
            `Filtros: situação ${safe(statusFilter || 'Todas')}; busca ${safe(searchFilter || 'Sem filtro')}. Exibindo ${count(rows.length)} de ${count(allRows.length)} documentos.`
        );
    section('Indicadores de validação');
    info('XMLs analisados', count(sum.total ?? allRows.length));
    info('Resultado da conciliação', v.reportProcessed ? 'Processada' : 'Não realizada');
    info('Validados', count(sum.ok));
    info('Faltantes / divergentes', `${count(sum.faltantes)} / ${count(sum.divergentes)}`);
    info('A conferir / cancelados', `${count(sum.conferir)} / ${count(sum.canceladas)}`);
    info('Erros / duplicados', `${count(sum.erros)} / ${count(sum.duplicados)}`);
    info('Linhas do relatório sem XML', count(sum.linhasSemXml));
    section('Conciliação financeira');
    const xmlCents = allRows
        .filter(r => !r.homologacao)
        .reduce((a, r) => a + Math.round(Number(r.valor || 0) * 100), 0);
    const reportCents = Math.round(Number(sum.valorTotalRelatorio || 0) * 100);
    const matched = allRows.filter(r => r.valorRelatorio != null && r.metodo === 'Número + série');
    const diff = matched.reduce(
        (a, r) =>
            a + Math.round(Number(r.valor || 0) * 100) - Math.round(Number(r.valorRelatorio || 0) * 100),
        0
    );
    info('Soma dos XMLs', brl(xmlCents / 100));
    info('Soma do relatório', v.reportProcessed ? brl(reportCents / 100) : 'Não comparado');
    info('Diferença global', v.reportProcessed ? brl((xmlCents - reportCents) / 100) : '—');
    info('Pareados por número e série', v.reportProcessed ? count(matched.length) : '—');
    info('Diferença dos pareados', v.reportProcessed ? brl(diff / 100) : '—');
    if (v.reportWarning) {
        section('Avisos do relatório');
        note(safe(v.reportWarning), C.amber);
    }
    const issues = rows.filter(r => !['OK', 'VALIDADO'].includes(r.status));
    section('Pendências e observações');
    note(
        issues.length
            ? `${count(issues.length)} documento(s) exigem atenção; detalhes na relação abaixo.`
            : 'Nenhuma pendência identificada nos documentos selecionados.',
        issues.length ? C.red : C.green
    );
    section('Relação analítica dos documentos');
    note(
        `${count(rows.length)} documentos detalhados. Valores indisponíveis no relatório são exibidos como “—”.`
    );
    for (let i = 0; i < rows.length; i++) {
        const r = rows[i],
            observ = Array.isArray(r.observacoes) ? r.observacoes.join('; ') : r.observacoes || 'Nenhuma';
        const fields = [
            `Valor XML: ${brl(r.valor)}    Valor relatório: ${r.valorRelatorio == null ? '—' : brl(r.valorRelatorio)}    Diferença: ${r.valorRelatorio == null ? '—' : brl(Number(r.valor || 0) - Number(r.valorRelatorio))}`,
            `Situação fiscal: ${safe(r.situacao)}    Emitente: ${safe(r.emitente || 'Não informado')}`,
            `Chave de acesso: ${safe(r.chave || 'Não informada')}`,
            `Observações: ${safe(observ)}`,
        ];
        pdf.font('Helvetica').fontSize(8);
        const heights = fields.map(f => pdf.heightOfString(f, { width: W - 24, lineGap: 2 }));
        const total = 31 + heights.reduce((a, b) => a + b + 5, 0) + 10;
        ensure(total + 7);
        const y = pdf.y;
        pdf.roundedRect(L, y, W, total, 6).fill(C.bg);
        pdf.roundedRect(L, y, W, 26, 6).fill(C.ink);
        pdf.rect(L, y + 19, W, 7).fill(C.ink);
        pdf.rect(L, y, 4, 26).fill(['OK', 'VALIDADO'].includes(r.status) ? C.green : C.orange);
        pdf.font('Helvetica-Bold').fontSize(8.6).fillColor(C.white);
        put(
            `${i + 1}. NF ${safe(r.numero)} / Série ${safe(r.serie)}  •  Modelo ${safe(r.modelo)}  •  ${label(r.status)}`,
            L + 12,
            y + 8,
            W - 24,
            { height: 16, ellipsis: true }
        );
        let yy = y + 34;
        for (let j = 0; j < fields.length; j++) {
            pdf.font('Helvetica')
                .fontSize(8)
                .fillColor(j === 3 && issues.includes(r) ? C.red : C.ink);
            put(fields[j], L + 12, yy, W - 24, { lineGap: 2 });
            yy += heights[j] + 5;
        }
        pdf.y = y + total + 9;
    }
    if (Array.isArray(v.linhasSemXml) && v.linhasSemXml.length) {
        section('Linhas do relatório sem XML correspondente');
        for (const r of v.linhasSemXml)
            note(`NF ${safe(r.numero)} / série ${safe(r.serie)} — ${brl(r.valor)} — Linha ${safe(r.linha)}`);
    }
    if (Array.isArray(v.errors) && v.errors.length) {
        section('Erros de processamento');
        for (const e of v.errors) note(safe(typeof e === 'string' ? e : JSON.stringify(e)), C.red);
    }
    section('Integridade e rastreabilidade');
    const digest = crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
    note(`SHA-256 do registro JSON armazenado:\n${digest}`);
    note('Este relatório não substitui a verificação de autenticidade fiscal junto aos órgãos competentes.');
    const pages = pdf.bufferedPageRange();
    for (let i = 0; i < pages.count; i++) {
        pdf.switchToPage(pages.start + i);
        pdf.moveTo(L, 779)
            .lineTo(L + W, 779)
            .strokeColor(C.line)
            .stroke();
        pdf.font('Helvetica').fontSize(7.5).fillColor(C.muted);
        put('© 2026 NEXFIS — Vinícius de Souza Solique. Software livre sob a licença AGPL-3.0.', L, 785, 365, {
            lineBreak: false,
        });
        put(`Página ${i + 1} de ${pages.count}`, L + 365, 785, 144, { align: 'right', lineBreak: false });
    }
}

module.exports = (app, { auth, audit, store }) =>
    app.get('/api/history/:id/report.pdf', auth, (req, res) => {
        const id = String(req.params.id || '');
        if (!/^[a-f0-9-]{36}$/i.test(id)) return res.status(400).json({ error: 'ID inválido' });
        const mode = String(req.query.mode || 'analitico').toLowerCase();
        if (!['sintetico', 'analitico'].includes(mode))
            return res.status(400).json({ error: 'Tipo de relatório inválido' });
        let v;
        try {
            v = store.getValidation(id);
        } catch {
            v = null;
        }
        if (!v) return res.status(404).json({ error: 'Validação não encontrada' });
        const stamp = localStamp(v.data) || 'Sem_Data';
        const filename = `Auditoria_${mode === 'sintetico' ? 'Sintetica' : 'Analitica'}_${stamp}.pdf`;
        const allRows = Array.isArray(v.results) ? v.results : [];
        const statusFilter = String(req.query.status || '')
            .toUpperCase()
            .slice(0, 24);
        const searchFilter = String(req.query.search || '')
            .trim()
            .slice(0, 120);
        const normalize = value =>
            String(value)
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .toLocaleLowerCase('pt-BR');
        const terms = searchFilter ? normalize(searchFilter).split(/\s+/) : [];
        const values = value =>
            value == null
                ? []
                : typeof value === 'object'
                  ? Object.values(value).flatMap(values)
                  : [String(value)];
        const rows = allRows.filter(row => {
            if (
                statusFilter &&
                row.status !== statusFilter &&
                !(statusFilter === 'VALIDADO' && row.status === 'OK')
            )
                return false;
            if (!terms.length) return true;
            const indexed = normalize(values(row).join(' '));
            return terms.every(term => indexed.includes(term));
        });
        const sum = v.resumo || {};
        const pdf = new PDFDocument({
            size: 'A4',
            margin: 43,
            bufferPages: true,
            info: {
                Title: `Auditoria ${mode} - NEXFIS`,
                Author: 'NEXFIS',
                Subject: 'Conferência de documentos fiscais',
            },
        });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader(
            'Content-Disposition',
            `${req.query.preview === '1' ? 'inline' : 'attachment'}; filename="${filename}"`
        );
        audit('AUDIT_PDF_EXPORT', req, { id, mode, filename });
        pdf.pipe(res);
        if (mode === 'sintetico') {
            premiumSynthetic(pdf, v, rows, allRows, sum, id, statusFilter, searchFilter);
            pdf.end();
            return;
        }
        // Relatório analítico premium: conteúdo integral, paginação e cores consistentes com o sintético.
        premiumAnalytical(pdf, v, rows, allRows, sum, id, statusFilter, searchFilter);
        pdf.end();
    });
