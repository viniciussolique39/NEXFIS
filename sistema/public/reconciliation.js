const fiscalCents = value => Math.round(Number(value ?? 0) * 100);

function showDifferenceSummary(data, paired, total) {
    const panel = $('differenceSummary');
    panel.hidden = !data.reportProcessed;
    $('differenceRows').replaceChildren();
    if (panel.hidden) return;
    const pairedSet = new Set(paired);
    const contributions = [];
    for (const [index, doc] of (data.results || []).entries()) {
        const linked = pairedSet.has(doc);
        const delta = fiscalCents(doc.valor) - (linked ? fiscalCents(doc.valorRelatorio) : 0);
        if (linked && !delta && ['OK','VALIDADO'].includes(doc.status)) continue;
        const evidence = (doc.observacoes || []).join(' · ');
        const reason = linked ? (evidence || (doc.status === 'CANCELADA' ? 'Cancelamento registrado no XML' :
            delta ? 'Diferença de até R$ 0,01, dentro da tolerância' : doc.status)) :
            (evidence || 'XML sem linha vinculada');
        contributions.push({number:doc.numero, series:doc.serie, reason, delta, index});
    }
    for (const row of data.linhasSemXml || []) {
        contributions.push({number:row.numero, series:row.serie,
            reason:'Linha ' + row.linha + ' do relatório sem XML correspondente', delta:-fiscalCents(row.valor)});
    }
    const remaining = total - contributions.reduce((sum,item)=>sum+item.delta,0);
    if (remaining) contributions.push({delta:remaining,reason:'Saldo do relatório sem atribuição segura a uma nota'});
    contributions.sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta));
    $('differenceExplanation').textContent = contributions.length
        ? 'Diferença total: ' + fmt(total/100) + '. Valores positivos somam pelo XML; negativos somam pelo relatório.'
        : 'Os valores coincidem e todas as linhas estão vinculadas.';
    $('differenceRows').innerHTML = contributions.map(item => {
        const name = item.number ? esc(item.number + ' / ' + item.series) : '—';
        const button = Number.isInteger(item.index)
            ? '<button type="button" class="outline" data-fiscal-document="' + item.index + '">Conferir nota</button>' : '—';
        return '<tr><td>'+name+'</td><td>'+esc(item.reason)+'</td><td class="reconciliation-value-changed">'+fmt(item.delta/100)+'</td><td>'+button+'</td></tr>';
    }).join('');
}
$('differenceRows').addEventListener('click', event => {
    const button = event.target.closest('[data-fiscal-document]');
    if (button) openFiscalDocument(results[Number(button.dataset.fiscalDocument)]);
});

function documentComparison(doc) {
    const source = doc.camposRelatorio;
    const fields = [['Total',doc.valor,doc.valorRelatorio],['Frete',doc.frete,source?.frete],
        ['Desconto',doc.desconto,source?.desconto]];
    const table = fields.map(([label,xml,report])=>{
        const delta = xml == null || report == null ? null : fiscalCents(xml)-fiscalCents(report);
        return '<tr><th scope="row">'+label+'</th><td>'+fmt(xml)+'</td><td>'+fmt(report)+
            '</td><td class="'+(delta ? 'reconciliation-value-changed' : '')+'">'+(delta === null ? '—' : fmt(delta/100))+'</td></tr>';
    }).join('');
    const evidence = (doc.observacoes || []).join(' · ');
    return '<h3>XML e relatório lado a lado</h3><p>'+
        (doc.linhaRelatorio != null ? 'Linha do relatório: '+esc(doc.linhaRelatorio) : 'Sem linha do relatório vinculada.')+
        '</p><div class="v62-scroll"><table><thead><tr><th>Campo</th><th>XML</th><th>Relatório</th><th>Diferença</th></tr></thead><tbody>'+
        table+'</tbody></table></div>' + (evidence ? '<p>'+esc(evidence)+'</p>' : '') +
        (source?.trecho ? '<details><summary>Trecho do relatório</summary><pre class="xml-preview">'+esc(source.trecho)+'</pre></details>' : '');
}

const selectedValidations = new Map();
function updateHistoryComparison() {
    const selected = selectedValidations.size;
    $('historyCompareSelection').textContent = selected
        ? selected + ' de 2 selecionadas: ' + [...selectedValidations.values()].join(' / ')
        : 'Selecione duas validações na lista para comparar.';
    $('historyCompare').disabled = selected !== 2;
    $('historyCompareClear').disabled = !selected;
    for (const box of document.querySelectorAll('[data-compare-validation]')) {
        box.checked = selectedValidations.has(box.dataset.compareValidation);
        box.disabled = selected === 2 && !box.checked;
    }
}
$('historyBody').addEventListener('change', event => {
    const box = event.target.closest('[data-compare-validation]');
    if (!box) return;
    if (box.checked && selectedValidations.size < 2) selectedValidations.set(box.dataset.compareValidation, box.dataset.label);
    if (!box.checked) selectedValidations.delete(box.dataset.compareValidation);
    updateHistoryComparison();
});
$('historyCompareClear').onclick = () => { selectedValidations.clear(); updateHistoryComparison(); };
function matchableDocuments(documents) {
    const byKey = new Map();
    const repeated = new Set();
    let missing = 0;
    for (const doc of documents) {
        if (!/^\d{44}$/.test(doc.chave || '')) { missing++; continue; }
        if (byKey.has(doc.chave)) repeated.add(doc.chave);
        else byKey.set(doc.chave,doc);
    }
    return {byKey,repeated,missing};
}
function comparisonRows(earlier, later) {
    const before = matchableDocuments(earlier), after = matchableDocuments(later);
    const keys = new Set([...before.byKey.keys(),...after.byKey.keys()]);
    const changes = [];
    for (const key of keys) {
        if (before.repeated.has(key) || after.repeated.has(key)) continue;
        const a = before.byKey.get(key), b = after.byKey.get(key);
        const label = doc => doc ? [doc.status,fmt(doc.valor),fmt(doc.valorRelatorio)].join(' · ') : 'Ausente';
        const version = doc => doc && [doc.status,doc.situacao,doc.valor,doc.valorRelatorio,doc.observacoes];
        if (JSON.stringify(version(a)) === JSON.stringify(version(b))) continue;
        const change = !a ? 'Entrou na validação' : !b ? 'Saiu da validação' :
            !['OK','VALIDADO','CANCELADA'].includes(a.status) && b.status === 'OK' ? 'Pendência resolvida' :
            a.status !== b.status ? 'Resultado alterado' : 'Dados ou valores alterados';
        changes.push({doc:b || a,before:label(a),after:label(b),change});
    }
    return {changes, ignored:before.missing+after.missing, ambiguous:new Set([...before.repeated,...after.repeated]).size};
}
$('historyCompare').onclick = async () => {
    const ids = [...selectedValidations.keys()];
    if (ids.length !== 2) return;
    const status = $('historyCompareSelection');
    $('historyCompare').disabled = true;
    try {
        const records = await Promise.all(ids.map(async id => {
            const response = await fetch('/api/history/'+encodeURIComponent(id));
            const record = await response.json();
            if (!response.ok) throw new Error(record.error || 'Não foi possível abrir a validação.');
            if (!Array.isArray(record.results)) throw new Error('Uma das validações não possui detalhes por documento.');
            return record;
        }));
        records.sort((a,b)=>new Date(a.data)-new Date(b.data));
        const [original,latest]=records;
        const {changes,ignored,ambiguous}=comparisonRows(original.results,latest.results);
        const date = record => new Date(record.data).toLocaleString('pt-BR');
        $('historyCompareDescription').textContent = date(original)+' → '+date(latest)+' · '+changes.length+' mudança(s) por chave de acesso.'+
            (ignored ? ' '+ignored+' documento(s) sem chave válida.' : '')+
            (ambiguous ? ' '+ambiguous+' chave(s) repetida(s) excluída(s) da comparação.' : '');
        $('historyCompareRows').innerHTML = changes.map(({doc,before,after,change})=>
            '<tr><td title="'+esc(doc.chave)+'">'+esc(doc.numero+' / '+doc.serie)+'</td><td>'+esc(before)+
            '</td><td>'+esc(after)+'</td><td>'+esc(change)+'</td></tr>').join('') ||
            '<tr><td colspan="4">Nenhuma mudança nas notas comparáveis.</td></tr>';
        $('historyCompareDialog').showModal();
    } catch (error) { status.textContent = error.message; }
    finally { $('historyCompare').disabled = selectedValidations.size !== 2; }
};
