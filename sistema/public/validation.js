// NEXFIS: validation
// Pesquisa local sobre os resultados da validação atual, sem novas requisições.
function normalizeSearch(value) {
    return String(value ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLocaleLowerCase('pt-BR')
        .trim();
}
// Indexa todos os campos disponíveis do resultado, inclusive dados aninhados,
// itens, tributos, texto XML e linha original extraída do relatório.
// O índice é reconstruído ao abrir outra validação (novos objetos).
const searchIndex = new WeakMap();
function indexDocument(row) {
    if (searchIndex.has(row)) return searchIndex.get(row);
    const values = [];
    const seen = new WeakSet();
    function visit(value) {
        if (value == null) return;
        if (typeof value === 'object') {
            if (seen.has(value)) return;
            seen.add(value);
            for (const v of Object.values(value)) visit(v);
        } else if (typeof value !== 'function') {
            values.push(String(value));
        }
    }
    visit(row);
    const searchable = normalizeSearch(values.join(' '));
    searchIndex.set(row, searchable);
    return searchable;
}
function matchesSearch(row, query) {
    if (!query) return true;
    const text = indexDocument(row);
    // Qualquer termo, inclusive 01, pode aparecer em qualquer informação
    // presente no XML ou na linha de relatório associada ao documento.
    return query.split(/\s+/).every(term => text.includes(term));
}
function filteredResults() {
    const query = normalizeSearch($('search').value);
    const status = $('filter').value;
    return results.filter(
        row =>
            (!status ||
                (status === 'VALIDADO' ? ['VALIDADO', 'OK'].includes(row.status) : row.status === status)) &&
            matchesSearch(row, query)
    );
}
// Lotes grandes (dezenas de milhares de notas): a tabela mostra 500 linhas por vez.
const ROW_PAGE = 500;
let visibleRows = ROW_PAGE;
function render(keepPage) {
    if (keepPage !== true) visibleRows = ROW_PAGE;
    const filtered = filteredResults();
    if (typeof renderReportOnlyRows === 'function') renderReportOnlyRows();
    const counter = $('searchCount');
    if (counter) {
        const q = $('search').value.trim();
        counter.textContent =
            q || $('filter').value
                ? `${filtered.length} de ${results.length} documento(s) encontrado(s)`
                : `${results.length} documento(s) na conferência`;
    }
    const hidden = filtered.length - visibleRows;
    $('resultBody').innerHTML =
        filtered
            .slice(0, visibleRows)
            .map(
                x =>
                    `<tr class="doc-row" data-key="${esc(x.hash)}" title="Clique para visualizar o documento"><td>${esc(x.numero)}</td><td>${esc(x.serie)}</td><td title="${esc(x.emitente)}">${esc(x.emitente)}</td><td>${fmt(x.valor)}</td><td>${fmt(x.valorRelatorio)}</td><td>${esc(x.situacao)}</td><td><span class="tag ${esc(x.status)}">${esc(x.status === 'OK' || x.status === 'VALIDADO' ? 'Validado' : x.status.charAt(0) + x.status.slice(1).toLowerCase())}</span></td><td title="${esc((x.observacoes || []).join('; '))}">${esc((x.observacoes || []).join('; ') || '—')}</td></tr>`
            )
            .join('') +
            (hidden > 0
                ? `<tr><td colspan="8">Mostrando ${visibleRows} de ${filtered.length}. Use a pesquisa ou os filtros, ou <button type="button" class="outline" data-show-more>mostrar mais ${Math.min(ROW_PAGE, hidden)}</button></td></tr>`
                : '') ||
        '<tr><td colspan="8">Nenhum documento encontrado para a pesquisa e os filtros selecionados.</td></tr>';
}
$('resultBody').addEventListener('click', event => {
    if (!event.target.closest('[data-show-more]')) return;
    visibleRows += ROW_PAGE;
    render(true);
});
// Atualização imediata durante a digitação, inclusive após abrir o histórico.
$('search').addEventListener('input', render);
$('search').addEventListener('search', render);
// Enter executa a pesquisa sem enviar formulário, baixar arquivo ou recarregar a página.
$('search').addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        render();
    }
});
$('filter').addEventListener('change', render);

function isLegacyInutilizacao({ arquivo, erro }) {
    return (
        /(?:^|[-_/\\])(?:nfce?-)?inut\.xml$/i.test(arquivo || '') &&
        erro === 'Não é um XML de NF-e/NFC-e (infNFe ausente)'
    );
}
function renderValidationErrors(errors, events = []) {
    const legacy = errors.filter(isLegacyInutilizacao);
    errors = errors.filter(error => !isLegacyInutilizacao(error));
    events = [
        ...events,
        ...legacy.map(({ arquivo }) => ({
            arquivo,
            tipo: 'inutilizacao',
            significado: 'Possível inutilização de numeração',
            legado: true,
        })),
    ];
    const target = $('validationFileErrors');
    if (!target) return;
    target.replaceChildren();
    target.classList.toggle('fiscal-events-only', !errors.length);
    if (!errors.length && !events.length) {
        target.hidden = true;
        return;
    }
    target.hidden = false;
    const heading = document.createElement('strong');
    heading.textContent = `${errors.length} arquivo(s) com problema de leitura`;
    if (errors.length) target.append(heading);
    const list = document.createElement('ul');
    for (const error of errors) {
        const item = document.createElement('li');
        const name = document.createElement('strong');
        name.textContent = readableFilename(error.arquivo || 'Arquivo');
        const reason = document.createElement('span');
        reason.textContent = ': ' + (error.erro || 'Erro desconhecido');
        item.append(name, reason);
        list.append(item);
    }
    if (errors.length) target.append(list);
    if (events.length) {
        const details = document.createElement('details');
        details.className = 'fiscal-events-disclosure';
        const title = document.createElement('summary');
        title.textContent =
            events.length === 1 ? '1 ocorrência fiscal' : `${events.length} ocorrências fiscais`;
        const occurrences = document.createElement('ul');
        for (const event of events) {
            const item = document.createElement('li');
            if (event.tipo === 'lacuna') {
                item.textContent = `Lacuna no lote · CNPJ ${event.cnpj} · modelo ${event.modelo} · série ${event.serie} · numeração ${event.inicio} a ${event.fim}`;
                occurrences.append(item);
                continue;
            }
            if (event.tipo === 'inutilizacao') {
                const range = event.inicio && event.fim ? `Numeração ${event.inicio} a ${event.fim}` : '';
                item.textContent = [
                    readableFilename(event.arquivo),
                    event.significado,
                    range,
                    event.cStat && 'cStat ' + event.cStat,
                    event.motivo,
                    event.legado
                        ? 'Identificada pelo nome do arquivo · protocolo não verificado'
                        : event.confirmado
                          ? 'Inutilização homologada'
                          : 'Inutilização sem confirmação',
                ]
                    .filter(Boolean)
                    .join(' · ');
                occurrences.append(item);
                continue;
            }
            item.textContent = [
                event.arquivo,
                event.codigo || 'Código ausente',
                event.significado,
                event.cStat ? 'cStat ' + event.cStat : 'Sem retorno no XML',
                event.motivo,
                event.confirmado
                    ? 'Cancelamento confirmado'
                    : String(event.significado || '').startsWith('Cancelamento')
                      ? 'Cancelamento não confirmado'
                      : 'Não altera a situação da nota',
            ]
                .filter(Boolean)
                .join(' · ');
            occurrences.append(item);
        }
        details.append(title, occurrences);
        target.append(details);
    }
}
let reprocessSource = null;
function prepareLegacyReprocess(id) {
    reprocessSource = id;
    page('validacao');
    $('message').textContent = 'Selecione os arquivos originais e clique em Reprocessar lote.';
    $('xmlFiles').focus();
}
function renderBatchComparison(data) {
    const panel = $('batchComparison');
    const previous = data.comparison;
    panel.hidden = !previous;
    panel.replaceChildren();
    if (!previous) return;
    const summary = data.summary || data.resumo;
    const title = document.createElement('h2');
    title.textContent = 'Comparação com a validação anterior';
    const date = document.createElement('p');
    date.textContent = 'Validação anterior: ' + new Date(previous.data).toLocaleString('pt-BR');
    const grid = document.createElement('div');
    grid.className = 'competencia-grid';
    for (const [field, label] of Object.entries({
        total: 'XMLs analisados',
        ok: 'Conformes ou validados',
        faltantes: 'Faltantes',
        divergentes: 'Divergentes',
        conferir: 'A conferir',
        canceladas: 'Canceladas',
        erros: 'Erros de leitura',
        linhasSemXml: 'Linhas sem XML',
    })) {
        const card = document.createElement('div');
        const name = document.createElement('span');
        const values = document.createElement('strong');
        name.textContent = label;
        values.textContent = (previous.resumo?.[field] ?? 0) + ' → ' + (summary?.[field] ?? 0);
        card.append(name, values);
        grid.append(card);
    }
    const original = document.createElement('button');
    original.type = 'button';
    original.className = 'outline';
    original.dataset.id = previous.id;
    original.textContent = 'Abrir validação anterior';
    original.onclick = () => openArchivedValidation(original);
    panel.append(title, date, grid, original);
}
$('reprocess').onclick = () => {
    if (!$('run').disabled) runValidation(true);
};
$('run').onclick = () => runValidation(false);
async function runValidation(reprocess) {
    const files = $('xmlFiles').files;
    if (!files.length) {
        $('message').textContent = 'Selecione pelo menos um arquivo XML, ZIP, RAR ou 7z.';
        return;
    }
    const fd = new FormData();
    if (reprocess) {
        fd.append('reprocess', '1');
        if (reprocessSource) fd.append('reprocessFrom', reprocessSource);
    } else reprocessSource = null;
    for (const f of files) fd.append('xmls', f);
    if ($('reportFile').files[0]) fd.append('report', $('reportFile').files[0]);
    $('run').disabled = true;
    $('reprocess').disabled = true;
    const startedAt = performance.now();
    $('run').textContent = 'Processando...';
    $('message').textContent = 'Analisando documentos. Aguarde...';
    renderValidationErrors([]);
    try {
        const response = await fetch('/api/validate', { method: 'POST', body: fd });
        const data = await response.json();
        if (!response.ok) {
            // Uma tentativa malsucedida não pode deixar indicadores de uma execução anterior na tela.
            results = [];
            lastValidationId = null;
            $('resultsArea').hidden = true;
            for (const id of ['rTotal', 'rOk', 'rMissing', 'rBad']) $(id).textContent = '0';
            renderValidationErrors(data.errors || [], data.fiscalEvents || []);
            throw Error(data.error || 'Falha na validação');
        }
        results = data.results;
        lastValidationId = data.id;
        $('resultsArea').hidden = false;
        updateReverseAudit(data);
        const s = data.summary;
        for (const [id, v] of Object.entries({
            rTotal: s.total,
            rOk: s.ok,
            rMissing: s.faltantes,
            rBad: s.divergentes,
        }))
            $(id).textContent = v;
        $('message').textContent =
            `Análise concluída em ${((performance.now() - startedAt) / 1000).toFixed(2)}s: ${s.total} XML(s), ${s.linhasRelatorio} linha(s) de relatório. ${data.reportWarning || ''}`;
        reprocessSource = null;
        renderBatchComparison(data);
        updateFinancial(data);
        drawChart(s);
        renderValidationErrors(data.errors || [], data.fiscalEvents || []);
        render();
        showDuplicates(data.duplicates || []);
        await loadOverview();
    } catch (e) {
        $('message').textContent = 'Erro: ' + e.message;
    } finally {
        $('run').disabled = false;
        $('reprocess').disabled = false;
        $('run').textContent = 'Executar validação ↗';
    }
}
$('export').onclick = () => {
    const cols = [
        'arquivo',
        'numero',
        'serie',
        'chave',
        'emitente',
        'cnpj',
        'emissao',
        'situacao',
        'cstat',
        'valor',
        'valorRelatorio',
        'status',
        'metodo',
        'observacoes',
    ];
    const rows = [
        cols.join(';'),
        ...results.map(r =>
            cols
                .map(
                    k =>
                        '"' +
                        String(Array.isArray(r[k]) ? r[k].join(' | ') : (r[k] ?? ''))
                            .replace(/^([\s]*)([=+\-@])/, "'$1$2")
                            .replace(/"/g, '""') +
                        '"'
                )
                .join(';')
        ),
    ];
    const blob = new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'validacao_xml_' + new Date().toISOString().slice(0, 10) + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
// Corrige nomes antigos salvos com UTF-8 interpretado como Latin-1.
function readableFilename(name) {
    if (typeof name !== 'string' || !/[ÃÂâ][\x80-\xBF\u00a0-\u00ff]/.test(name)) return name;
    try {
        const bytes = Uint8Array.from(name, c => c.charCodeAt(0));
        const fixed = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        return fixed.includes('�') ? name : fixed;
    } catch {
        return name;
    }
}
