const fiscalCents = value => Math.round(Number(value ?? 0) * 100);

let currentDifference;
async function showDifferenceSummary(data) {
    const panel = $('differenceSummary');
    panel.hidden = !data.reportProcessed;
    currentDifference = null;
    $('differenceRows').replaceChildren();
    for (const element of ['differenceTable', 'differenceEmpty', 'differenceExport'])
        $(element).hidden = true;
    if (panel.hidden) return;
    const id = data.id;
    const endpoint = '/api/history/' + encodeURIComponent(id) + '/difference';
    $('differenceExport').href = endpoint + '.xlsx';
    $('differenceExplanation').textContent = 'Carregando composição...';
    try {
        const response = await fetch(endpoint);
        const result = await response.json();
        if (lastValidationId !== id) return;
        if (!response.ok) throw Error(result.error);
        renderDifference(result, id);
    } catch (error) {
        if (lastValidationId === id) $('differenceExplanation').textContent = error.message;
    }
}
function renderDifference(data, id) {
    currentDifference = { ...data, id };
    $('differenceExport').hidden = false;
    $('differenceTable').hidden = !data.items.length;
    $('differenceEmpty').hidden = Boolean(data.items.length);
    $('differenceExplanation').textContent =
        'Diferença total: ' +
        fmt(data.total / 100) +
        '. Valores positivos somam pelo XML; negativos somam pelo relatório.';
    $('differenceRows').innerHTML = data.items
        .map(item => {
            const index = results.findIndex(doc => doc.hash === item.hash);
            const button =
                index < 0
                    ? '—'
                    : '<button type="button" class="outline" data-fiscal-document="' +
                      index +
                      '">Conferir nota</button>';
            return (
                '<tr><td>' +
                esc(item.numero ? item.numero + ' / ' + item.serie : '—') +
                '</td><td>' +
                esc(item.motivo) +
                '</td><td class="reconciliation-value-changed">' +
                fmt(item.centavos / 100) +
                '</td><td>' +
                button +
                '</td></tr>'
            );
        })
        .join('');
}

function manualReview(doc) {
    const rows = doc.linhasCandidatas || [];
    if (!rows.length) return '';
    const prior = currentDifference?.reviews?.[doc.hash];
    return (
        '<h3>Revisar vínculo ambíguo</h3>' +
        (prior
            ? '<p>Vínculo registrado na linha ' +
              esc(prior.linha) +
              ' · ' +
              esc(new Date(prior.data).toLocaleString('pt-BR')) +
              ' · ' +
              esc(prior.usuario) +
              ' · ' +
              esc(prior.justificativa) +
              '</p>'
            : '<p>Aguardando conferência manual.</p>') +
        '<form id="reviewCandidate"><div class="v62-scroll"><table><thead><tr><th>Selecionar linha</th><th>Valor XML</th><th>Valor relatório</th><th>Trecho</th></tr></thead><tbody>' +
        rows
            .map(
                row =>
                    '<tr><td><label><input type="radio" name="linha" required value="' +
                    esc(row.linha) +
                    '"' +
                    (prior?.linha === row.linha ? ' checked' : '') +
                    '> Linha ' +
                    esc(row.linha) +
                    '</label></td><td>' +
                    fmt(doc.valor) +
                    '</td><td>' +
                    fmt(row.valor) +
                    '</td><td>' +
                    esc(row.original || '') +
                    '</td></tr>'
            )
            .join('') +
        '</tbody></table></div><p><label>Justificativa <textarea name="justificativa" required minlength="5" maxlength="500"></textarea></label></p>' +
        '<button class="outline" type="submit">Confirmar vínculo</button><p role="status" id="reviewCandidateStatus"></p></form>'
    );
}
function bindManualReview(doc) {
    const form = $('reviewCandidate');
    if (!form) return;
    const id = lastValidationId;
    form.onsubmit = async event => {
        event.preventDefault();
        const button = form.querySelector('button');
        const fields = new FormData(form);
        button.disabled = true;
        try {
            const response = await fetch('/api/history/' + encodeURIComponent(id) + '/difference/review', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    hash: doc.hash,
                    linha: Number(fields.get('linha')),
                    justificativa: fields.get('justificativa'),
                }),
            });
            const data = await response.json();
            if (!response.ok) throw Error(data.error);
            if (lastValidationId !== id) return;
            renderDifference(data, id);
            if ($('docDialog').open && form.isConnected) openFiscalDocument(doc);
        } catch (error) {
            if (form.isConnected) form.querySelector('[role=status]').textContent = error.message;
        } finally {
            button.disabled = false;
        }
    };
}
$('differenceRows').addEventListener('click', event => {
    const button = event.target.closest('[data-fiscal-document]');
    if (button) openFiscalDocument(results[Number(button.dataset.fiscalDocument)]);
});

function documentComparison(doc) {
    const chosen = currentDifference?.reviews?.[doc.hash]?.linha;
    const row = doc.linhasCandidatas?.find(item => item.linha === chosen);
    const source = row ? { ...row, trecho: row.original } : doc.camposRelatorio;
    const fields = [
        ['Total', doc.valor, row?.valor ?? doc.valorRelatorio],
        ['Frete', doc.frete, source?.frete],
        ['Desconto', doc.desconto, source?.desconto],
    ];
    const table = fields
        .map(([label, xml, report]) => {
            const delta = xml == null || report == null ? null : fiscalCents(xml) - fiscalCents(report);
            return (
                '<tr><th scope="row">' +
                label +
                '</th><td>' +
                fmt(xml) +
                '</td><td>' +
                fmt(report) +
                '</td><td class="' +
                (delta ? 'reconciliation-value-changed' : '') +
                '">' +
                (delta === null ? '—' : fmt(delta / 100)) +
                '</td></tr>'
            );
        })
        .join('');
    const evidence = (doc.observacoes || []).join(' · ');
    return (
        '<h3>XML e relatório lado a lado</h3><p>' +
        ((chosen ?? doc.linhaRelatorio) != null
            ? 'Linha do relatório: ' + esc(chosen ?? doc.linhaRelatorio)
            : 'Sem linha do relatório vinculada.') +
        '</p><div class="v62-scroll"><table><thead><tr><th>Campo</th><th>XML</th><th>Relatório</th><th>Diferença</th></tr></thead><tbody>' +
        table +
        '</tbody></table></div>' +
        (evidence ? '<p>' + esc(evidence) + '</p>' : '') +
        (source?.trecho
            ? '<details><summary>Trecho do relatório</summary><pre class="xml-preview">' +
              esc(source.trecho) +
              '</pre></details>'
            : '')
    );
}

const selectedValidations = new Map();
function updateHistoryComparison() {
    const selected = selectedValidations.size;
    const labels = [...selectedValidations.values()];
    $('historyCompareSelection').textContent =
        selected === 2
            ? `Pronto para comparar: ${labels[0]} e ${labels[1]}.`
            : selected === 1
              ? `Selecionada: ${labels[0]}. Marque mais uma para comparar.`
              : 'Marque duas validações para compará-las.';
    $('historyCompareBar').dataset.active = String(selected > 0);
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
    if (box.checked && selectedValidations.size < 2)
        selectedValidations.set(box.dataset.compareValidation, box.dataset.label);
    if (!box.checked) selectedValidations.delete(box.dataset.compareValidation);
    updateHistoryComparison();
});
$('historyCompareClear').onclick = () => {
    selectedValidations.clear();
    updateHistoryComparison();
};
function matchableDocuments(documents) {
    const byKey = new Map();
    const repeated = new Set();
    let missing = 0;
    for (const doc of documents) {
        if (!/^\d{44}$/.test(doc.chave || '')) {
            missing++;
            continue;
        }
        if (byKey.has(doc.chave)) repeated.add(doc.chave);
        else byKey.set(doc.chave, doc);
    }
    return { byKey, repeated, missing };
}
function comparisonRows(earlier, later) {
    const before = matchableDocuments(earlier),
        after = matchableDocuments(later);
    const keys = new Set([...before.byKey.keys(), ...after.byKey.keys()]);
    const changes = [];
    for (const key of keys) {
        if (before.repeated.has(key) || after.repeated.has(key)) continue;
        const a = before.byKey.get(key),
            b = after.byKey.get(key);
        const label = doc =>
            doc ? [doc.status, fmt(doc.valor), fmt(doc.valorRelatorio)].join(' · ') : 'Ausente';
        const version = doc =>
            doc && [doc.status, doc.situacao, doc.valor, doc.valorRelatorio, doc.observacoes];
        if (JSON.stringify(version(a)) === JSON.stringify(version(b))) continue;
        const change = !a
            ? 'Entrou na validação'
            : !b
              ? 'Saiu da validação'
              : !['OK', 'VALIDADO', 'CANCELADA'].includes(a.status) && ['OK', 'VALIDADO'].includes(b.status)
                ? 'Pendência resolvida'
                : a.status !== b.status
                  ? 'Resultado alterado'
                  : 'Dados ou valores alterados';
        changes.push({ doc: b || a, before: label(a), after: label(b), change });
    }
    return {
        changes,
        ignored: before.missing + after.missing,
        ambiguous: new Set([...before.repeated, ...after.repeated]).size,
    };
}
$('historyCompare').onclick = async () => {
    const ids = [...selectedValidations.keys()];
    if (ids.length !== 2) return;
    const status = $('historyCompareSelection');
    $('historyCompare').disabled = true;
    try {
        const records = await Promise.all(
            ids.map(async id => {
                const response = await fetch('/api/history/' + encodeURIComponent(id));
                const record = await response.json();
                if (!response.ok) throw new Error(record.error || 'Não foi possível abrir a validação.');
                if (!Array.isArray(record.results))
                    throw new Error('Uma das validações não possui detalhes por documento.');
                return record;
            })
        );
        records.sort((a, b) => new Date(a.data) - new Date(b.data));
        const [original, latest] = records;
        const { changes, ignored, ambiguous } = comparisonRows(original.results, latest.results);
        const date = record => new Date(record.data).toLocaleString('pt-BR');
        $('historyCompareDescription').textContent =
            date(original) +
            ' → ' +
            date(latest) +
            ' · ' +
            changes.length +
            ' mudança(s) por chave de acesso.' +
            (ignored ? ' ' + ignored + ' documento(s) sem chave válida.' : '') +
            (ambiguous ? ' ' + ambiguous + ' chave(s) repetida(s) excluída(s) da comparação.' : '');
        $('historyCompareRows').innerHTML =
            changes
                .map(
                    ({ doc, before, after, change }) =>
                        '<tr><td title="' +
                        esc(doc.chave) +
                        '">' +
                        esc(doc.numero + ' / ' + doc.serie) +
                        '</td><td>' +
                        esc(before) +
                        '</td><td>' +
                        esc(after) +
                        '</td><td>' +
                        esc(change) +
                        '</td></tr>'
                )
                .join('') || '<tr><td colspan="4">Nenhuma mudança nas notas comparáveis.</td></tr>';
        $('historyCompareDialog').showModal();
    } catch (error) {
        status.textContent = error.message;
    } finally {
        $('historyCompare').disabled = selectedValidations.size !== 2;
    }
};
