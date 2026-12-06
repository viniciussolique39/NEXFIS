// NEXFIS: details
// Linhas existentes apenas no relatório também participam da pesquisa.
let reportOnlyRows = [];
function renderReportOnlyRows() {
    const panel = $('reverseAudit');
    if (!panel || panel.hidden) return;
    const query = normalizeSearch($('search').value);
    const filtered = reportOnlyRows.filter(row => matchesSearch(row, query));
    $('reverseAuditEmpty').hidden = filtered.length > 0;
    $('reverseAuditTable').hidden = filtered.length === 0;
    $('reverseAuditRows').innerHTML = filtered
        .map(
            r =>
                `<tr><td>${esc(r.numero)}</td><td>${esc(r.serie)}</td><td>${fmt(r.valor)}</td><td>${esc(r.linha)}</td></tr>`
        )
        .join('');
}
function updateReverseAudit(data) {
    const panel = $('reverseAudit');
    if (!panel) return;
    reportOnlyRows = data.linhasSemXml || [];
    panel.hidden = !data.reportProcessed;
    renderReportOnlyRows();
}
function updateFinancial(data) {
    const s = data.summary || {},
        rows = (data.results || []).filter(row => !row.homologacao),
        hasReport = Boolean(data.reportProcessed);
    const xmlCents = rows.reduce((n, r) => n + Math.round(Number(r.valor || 0) * 100), 0);
    const reportCents = Math.round(Number(s.valorTotalRelatorio || 0) * 100);
    const paired = rows.filter(
        r => r.valorRelatorio !== null && r.valorRelatorio !== undefined && r.metodo === 'Número + série'
    );
    const matchedXml = paired.reduce((n, r) => n + Math.round(Number(r.valor || 0) * 100), 0);
    const matchedReport = paired.reduce((n, r) => n + Math.round(Number(r.valorRelatorio || 0) * 100), 0);
    const money = c => fmt(c / 100);
    $('financeXml').textContent = money(xmlCents);
    $('financeXmlCount').textContent = `${rows.length.toLocaleString('pt-BR')} XML(s) processado(s)`;
    $('financeReport').textContent = hasReport ? money(reportCents) : 'Não disponível';
    $('financeReportCount').textContent = hasReport
        ? `${s.linhasRelatorio || 0} registro(s) extraído(s) do relatório`
        : 'Nenhum relatório processado';
    $('financeDiff').textContent = hasReport ? money(xmlCents - reportCents) : 'Não comparado';
    $('financeMatched').textContent = hasReport ? money(matchedXml - matchedReport) : 'Não comparado';
    $('financeMatchedCount').textContent = `${paired.length} documento(s) vinculados por número e série`;
    showDifferenceSummary(data);
    const status = $('financeStatus');
    status.className = 'finance-badge';
    if (!hasReport) {
        status.textContent = 'Sem relatório';
        $('financeNote').textContent =
            'Não é possível comparar os totais sem um relatório fiscal interpretado.';
        return;
    }
    const allMatched = paired.length === rows.length && rows.length === (s.linhasRelatorio || 0);
    const equal = xmlCents === reportCents && matchedXml === matchedReport;
    status.textContent =
        allMatched && equal
            ? 'Totais conferidos'
            : equal
              ? 'Totais iguais — conferir cobertura'
              : 'Diferença identificada';
    status.classList.add(allMatched && equal ? 'finance-ok' : 'finance-warn');
    $('financeNote').textContent =
        allMatched && equal
            ? 'Os valores e as quantidades coincidem. Isso não substitui a verificação de situação fiscal e demais campos.'
            : 'A diferença geral considera todos os documentos de cada fonte. A diferença vinculada considera apenas pares com número e série coincidentes. Totais iguais não garantem que todas as notas estejam presentes.';
}
// Recupera os resultados persistidos sem reprocessar arquivos.
document.getElementById('historyBody').addEventListener('click', e => {
    const btn = e.target.closest('.history-open');
    if (btn) openArchivedValidation(btn);
});
async function openArchivedValidation(btn) {
    btn.disabled = true;
    const old = btn.textContent;
    btn.textContent = 'Abrindo...';
    try {
        await refreshArchivedValidation(btn.dataset.id, true);
        page('validacao');
    } catch (err) {
        alert(err.message);
    } finally {
        btn.disabled = false;
        btn.textContent = old;
    }
}
async function refreshArchivedValidation(id, opening = false) {
    const response = await fetch('/api/history/' + encodeURIComponent(id), { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw Error(data.error || 'Falha ao atualizar validação');
    if (!opening && lastValidationId !== id) return;
    if (opening) {
        $('search').value = '';
        $('filter').value = '';
    }
    results = data.results || [];
    lastValidationId = data.id;
    const archivedErrors = data.errors || [];
    const legacyCount = archivedErrors.filter(isLegacyInutilizacao).length;
    const s = { ...data.resumo, erros: Math.max(0, (data.resumo?.erros || 0) - legacyCount) };
    $('resultsArea').hidden = false;
    updateReverseAudit(data);
    for (const [id, v] of Object.entries({
        rTotal: s.total || 0,
        rOk: s.ok || 0,
        rMissing: s.faltantes || 0,
        rBad: s.divergentes || 0,
    }))
        $(id).textContent = v;
    $('message').textContent =
        'Visualizando validação arquivada de ' +
        new Date(data.data).toLocaleString('pt-BR') +
        '. Nenhum arquivo foi reprocessado.';
    renderBatchComparison({ ...data, summary: s });
    updateFinancial({ ...data, summary: s, results });
    drawChart(s);
    renderValidationErrors(data.errors || [], data.fiscalEvents || []);
    $('errors').textContent = '';
    showDuplicates(data.duplicates || []);
    render();
}
// Conferência avançada: visualização fiscal e exportação de auditoria
function showDuplicates(items) {
    const el = $('duplicates');
    el.hidden = !items.length;
    if (items.length)
        el.innerHTML =
            '<b>Duplicidades identificadas (' +
            items.length +
            ')</b><p>' +
            items.map(x => esc(x.tipo + ' — ' + x.arquivo + ' — ' + x.chave)).join('<br>') +
            '</p>';
}
$('resultBody').addEventListener('click', e => {
    const tr = e.target.closest('tr[data-key]');
    if (tr) openFiscalDocument(results.find(x => x.hash === tr.dataset.key));
});
function openFiscalDocument(d) {
    if (!d) return;
    const rows = (d.itens || [])
        .map(
            x =>
                `<tr><td>${esc(x.codigo)}</td><td>${esc(x.descricao)}</td><td>${esc(x.ncm)}</td><td>${esc(x.cfop)}</td><td>${esc(x.quantidade)}</td><td>${fmt(x.total)}</td></tr>`
        )
        .join('');
    $('docTitle').textContent = `NF ${d.numero} / ${d.serie} · Modelo ${d.modelo}`;
    $('docDetail').innerHTML =
        `<p><b>Situação:</b> ${esc(d.situacao)} · <b>Resultado:</b> ${esc(d.status)}</p><p><b>Chave:</b> ${esc(d.chave)}<br><b>Emitente:</b> ${esc(d.emitente)} (${esc(d.cnpj)})<br><b>Destinatário:</b> ${esc(d.destinatario || 'Não informado')}<br><b>Emissão:</b> ${esc(d.emissao)}<br><b>Protocolo:</b> ${esc(d.protocolo || 'Não informado')}</p>${documentComparison(d)}${manualReview(d)}<h3>Valores e tributos</h3><p>Documento ${fmt(d.valor)} · Produtos ${fmt(d.produtos)} · Frete ${fmt(d.frete)} · Desconto ${fmt(d.desconto)} · ICMS ${fmt(d.tributos?.icms)} · PIS ${fmt(d.tributos?.pis)} · COFINS ${fmt(d.tributos?.cofins)}</p><h3>Itens</h3><div style="overflow:auto"><table><thead><tr><th>Código</th><th>Descrição</th><th>NCM</th><th>CFOP</th><th>Quantidade</th><th>Total</th></tr></thead><tbody>${rows}</tbody></table></div><details><summary>XML original</summary><pre class="xml-preview">${esc(d.xmlOriginal || 'Não armazenado nesta validação')}</pre></details>`;
    bindManualReview(d);
    if (!$('docDialog').open) $('docDialog').showModal();
}
$('closeDoc').onclick = () => $('docDialog').close();
$('docDialog').addEventListener('click', e => {
    if (e.target === $('docDialog')) $('docDialog').close();
});
$('exportPdf').onclick = async event => {
    event.preventDefault();
    if (!lastValidationId) {
        alert('Execute uma validação antes de exportar a auditoria.');
        return;
    }
    const button = $('exportPdf');
    const original = button.textContent;
    button.disabled = true;
    button.textContent = 'Gerando PDF...';
    try {
        const mode = $('auditPdfMode').value;
        const params = new URLSearchParams({
            mode,
            preview: '1',
            status: $('filter').value,
            search: $('search').value,
        });
        const url = '/api/history/' + encodeURIComponent(lastValidationId) + '/report.pdf?' + params;
        const response = await fetch(url, { credentials: 'same-origin' });
        if (!response.ok) {
            const err = await response.json().catch(() => ({}));
            throw new Error(err.error || 'Falha ao gerar PDF (' + response.status + ')');
        }
        const blob = await response.blob();
        if (!blob.size || !blob.type.includes('pdf'))
            throw new Error('O servidor não retornou um PDF válido.');
        const objectUrl = URL.createObjectURL(blob);
        const dialog = $('auditPdfPreview');
        const download = $('auditPdfDownload');
        const frame = $('auditPdfFrame');
        download.href = objectUrl;
        download.download = 'Auditoria_' + mode + '_' + lastValidationId.slice(0, 8) + '.pdf';
        frame.src = objectUrl;
        dialog.addEventListener(
            'close',
            () => {
                frame.removeAttribute('src');
                download.removeAttribute('href');
                URL.revokeObjectURL(objectUrl);
            },
            { once: true }
        );
        dialog.showModal();
    } catch (error) {
        alert('Não foi possível exportar a auditoria: ' + error.message);
    } finally {
        button.disabled = false;
        button.textContent = original;
    }
};
// Gestão 5.00.05a
