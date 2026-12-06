// NEXFIS: bootstrap

const $ = id => document.getElementById(id);
let results = [],
    lastValidationId = null;
const fmt = n => (n == null ? '—' : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const esc = s =>
    String(s ?? '').replace(
        /[&<>"']/g,
        c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
// Navegação centralizada: cada página carrega seus dados somente ao ser aberta.
const PAGE_LABELS = {
    dashboard: 'Visão geral',
    validacao: 'Validar documentos',
    historico: 'Histórico',
    empresas: 'Empresas',
    auditoria: 'Log de consultas',
    configuracoes: 'Configurações',
};

function page(id) {
    document.querySelectorAll('.page').forEach(element => {
        element.classList.toggle('active', element.id === id);
    });

    document.querySelectorAll('.nav').forEach(element => {
        element.classList.toggle('active', element.dataset.page === id);
    });

    $('crumb').textContent = PAGE_LABELS[id] || '';

    const pageLoaders = {
        dashboard: loadOverview,
        historico: () => window.nexfisLoadHistory(),
        empresas: () => window.nexfisOpenCompanies?.(),
        auditoria: loadAudit,
        configuracoes: () => window.nexfisLoadSettings?.(),
    };
    pageLoaders[id]?.();
    window.scrollTo(0, 0);
}

// Botões do cabeçalho: navegação e atualização sem recarregar o documento.
document.getElementById('headerLogsButton')?.addEventListener('click', () => page('auditoria'));
async function refreshButton(button, load) {
    if (button.disabled) return;
    button.disabled = true;
    button.classList.add('is-refreshing');
    button.setAttribute('aria-busy', 'true');
    try {
        await load();
    } catch (error) {
        console.error('Erro ao atualizar dados:', error);
        window.alert('Não foi possível atualizar os dados. Tente novamente.');
    } finally {
        button.disabled = false;
        button.classList.remove('is-refreshing');
        button.removeAttribute('aria-busy');
    }
}
const headerRefreshButton = document.getElementById('headerRefreshButton');
headerRefreshButton?.addEventListener('click', () => {
    const active = document.querySelector('.page.active')?.id || 'dashboard';
    const refreshers = {
        dashboard: loadOverview,
        auditoria: loadAudit,
        historico: () => window.nexfisLoadHistory(),
        empresas: () => window.nexfisLoadCompanies(),
        configuracoes: () => window.nexfisLoadSettings(),
        validacao: async () => {
            const id = lastValidationId;
            await Promise.all([loadCumulativeStats(), id ? refreshArchivedValidation(id) : undefined]);
        },
    };
    if (refreshers[active]) return refreshButton(headerRefreshButton, refreshers[active]);
});

document.querySelectorAll('.nav[data-page]').forEach(button => {
    button.addEventListener('click', () => page(button.dataset.page));
});

// Atalhos externos mantêm a aba do NEXFIS na visão geral.
document.querySelectorAll('.external-fiscal-link').forEach(link => {
    link.addEventListener('click', () => page('dashboard'));
});

// A marca NEXFIS também leva à visão geral, sem recarregar a página.
document.querySelectorAll('.nexfis-home-link').forEach(button => {
    button.addEventListener('click', () => {
        page('dashboard');
        document.getElementById('nexfisMenuBackdrop')?.click();
    });
});
// Resumo da visão geral: total, composição das notas e o que pede ação.
const OVERVIEW_PARTS = [
    { key: 'ok', name: 'Conformes', tone: 'good' },
    { key: 'semRelatorio', name: 'Validadas sem relatório', tone: 'info' },
    { key: 'revisar', name: 'Para revisar', tone: 'warning' },
    { key: 'faltantes', name: 'Faltantes', tone: 'critical' },
    { key: 'canceladas', name: 'Canceladas', tone: 'neutral' },
    { key: 'outras', name: 'Outras', tone: 'neutral' },
];
function renderOverview(t) {
    const number = new Intl.NumberFormat('pt-BR');
    const percent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 });
    // Nunca arredonda para 100% (ou 0%) quando falta (ou existe) uma nota.
    const share = (value, total) => {
        if (!total) return '—';
        const ratio = value / total;
        const safe = ratio > 0.999 && value < total ? 0.999 : ratio < 0.001 && value > 0 ? 0.001 : ratio;
        return percent.format(Math.floor(safe * 1000) / 1000);
    };
    const count = (n, one, many) => `${number.format(n)} ${n === 1 ? one : many}`;
    const total = t.total || 0;
    const parts = {
        ok: t.ok || 0,
        semRelatorio: t.processadosSemConciliacao || 0,
        revisar: (t.divergentes || 0) + (t.conferir || 0),
        faltantes: t.faltantes || 0,
        canceladas: t.canceladas || 0,
    };
    parts.outras = Math.max(0, total - Object.values(parts).reduce((a, b) => a + b, 0));
    $('ovTotal').textContent = number.format(total);
    $('ovRate').textContent = share(parts.ok, total);
    const shown = OVERVIEW_PARTS.filter(part => parts[part.key] > 0);
    const bar = $('ovBar');
    bar.replaceChildren(
        ...shown.map(part => {
            const segment = document.createElement('span');
            segment.className = 'ov-seg';
            segment.dataset.tone = part.tone;
            segment.style.flexGrow = String(parts[part.key]);
            segment.title = `${part.name}: ${number.format(parts[part.key])} (${share(parts[part.key], total)})`;
            return segment;
        })
    );
    bar.hidden = !total;
    bar.setAttribute(
        'aria-label',
        'Composição das notas conferidas: ' +
            shown.map(part => `${part.name} ${number.format(parts[part.key])}`).join(', ')
    );
    $('ovLegend').innerHTML = shown
        .map(
            part =>
                `<li data-tone="${part.tone}">${part.key === 'outras' ? '<span class="ov-legend-item">' : `<button type="button" class="ov-legend-item" data-categoria="${part.key}" title="Ver as notas">`}<span class="ov-dot" aria-hidden="true"></span>${esc(part.name)} <b>${number.format(parts[part.key])}</b> <span>${share(parts[part.key], total)}</span>${part.key === 'outras' ? '</span>' : '</button>'}</li>`
        )
        .join('');
    const tile = (id, value, tone, note, empty) => {
        $(id).textContent = number.format(value);
        const box = $(id).closest('.ov-tile');
        box.dataset.tone = value ? tone : 'good';
        if (note) $(note).textContent = value ? empty[0] : empty[1];
    };
    tile('ovOk', parts.ok, 'good', 'ovOkNote', [
        `${share(parts.ok, total)} das notas conferidas`,
        'nenhuma ainda',
    ]);
    tile('ovReview', parts.revisar, 'warning', 'ovReviewNote', [
        `${count(t.divergentes || 0, 'divergente', 'divergentes')} · ${number.format(t.conferir || 0)} a conferir`,
        'nenhuma pendência',
    ]);
    tile('ovMissing', parts.faltantes, 'critical');
    tile('ovOrphan', t.linhasSemXml || 0, 'critical');
    const meta = [count(t.validacoes || 0, 'conferência no histórico', 'conferências no histórico')];
    const last = t.ultimaValidacao && new Date(t.ultimaValidacao);
    if (last && !Number.isNaN(last.getTime()))
        meta.push(
            `última em ${last.toLocaleDateString('pt-BR')} às ${last.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
        );
    $('ovMeta').textContent = total
        ? meta.join(' · ')
        : 'Nenhuma conferência ainda. Comece por "Nova validação".';
    document.querySelector('.ov-summary').setAttribute('aria-busy', 'false');
}
// Período do resumo (30 dias, 3 meses, 12 meses ou tudo), lembrado neste navegador.
function overviewPeriod() {
    try {
        return localStorage.getItem('nexfis.painel.dias') || '';
    } catch {
        return '';
    }
}
async function loadCumulativeStats() {
    try {
        const dias = overviewPeriod();
        const response = await fetch('/api/stats/periodo' + (dias ? '?dias=' + dias : ''), {
            cache: 'no-store',
        });
        if (!response.ok) throw new Error('Falha ao carregar os indicadores');
        const data = await response.json();
        renderOverview(data.atual);
        window.nexfisPainel?.(data);
    } catch (error) {
        $('ovMeta').textContent = 'Não foi possível carregar os totais históricos. Atualize a página.';
        console.error(error);
    }
}
async function loadOverview() {
    await loadCumulativeStats();
}
$('heroStart').onclick = () => page('validacao');
// Tela de nova validação: arquivos escolhidos, arrastar e soltar e o resumo do que será feito.
const UPLOAD_LIMIT_MB = 150;
function fileSize(bytes) {
    const mb = bytes / 1048576;
    return mb >= 1
        ? mb.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' MB'
        : Math.max(1, Math.round(bytes / 1024)).toLocaleString('pt-BR') + ' KB';
}
function fileChip(file) {
    const big = file.size > UPLOAD_LIMIT_MB * 1048576;
    return `<li${big ? ' class="is-error"' : ''}><span class="vx-file-name" title="${esc(file.name)}">${esc(file.name)}</span><span class="vx-file-size">${fileSize(file.size)}${big ? ' · acima de 150 MB' : ''}</span></li>`;
}
function renderUploadFiles() {
    const xmls = [...$('xmlFiles').files];
    const report = $('reportFile').files[0];
    const total = xmls.reduce((sum, f) => sum + f.size, 0);
    const shown = xmls.slice(0, 4);
    $('xmlInfo').innerHTML = xmls.length
        ? `<ul class="vx-file-list">${shown.map(fileChip).join('')}${xmls.length > shown.length ? `<li class="vx-more">+ ${(xmls.length - shown.length).toLocaleString('pt-BR')} outros</li>` : ''}</ul>` +
          `<div class="vx-files-foot"><span>${xmls.length.toLocaleString('pt-BR')} ${xmls.length === 1 ? 'arquivo' : 'arquivos'} · ${fileSize(total)}${xmls.length > 100 ? ' · <b class="vx-warn">máximo de 100 por lote</b>' : ''}</span><button type="button" class="vx-clear" data-clear="xmlFiles">Limpar</button></div>`
        : '';
    $('reportInfo').innerHTML = report
        ? `<ul class="vx-file-list">${fileChip(report)}</ul><div class="vx-files-foot"><span>Será conferido com as notas</span><button type="button" class="vx-clear" data-clear="reportFile">Remover</button></div>`
        : '<p class="vx-empty">Sem relatório, o NEXFIS valida os XMLs, mas não confere as notas com as vendas.</p>';
    $('vxXmlDrop').classList.toggle('is-filled', xmls.length > 0);
    $('vxReportDrop').classList.toggle('is-filled', !!report);
    $('vxXmlDrop').querySelector('b').textContent = xmls.length
        ? 'Trocar arquivos (arraste ou clique)'
        : 'Arraste os arquivos aqui ou clique para escolher';
    $('vxReportDrop').querySelector('b').textContent = report
        ? 'Trocar relatório (arraste ou clique)'
        : 'Arraste o relatório aqui ou clique para escolher';
    const files = `${xmls.length.toLocaleString('pt-BR')} ${xmls.length === 1 ? 'arquivo' : 'arquivos'} de notas`;
    $('vxPlan').innerHTML = !xmls.length
        ? 'Escolha os XMLs para começar.'
        : report
          ? `<b>Conferência completa:</b> ${files} comparados com <span class="vx-file-name">${esc(report.name)}</span>.`
          : `<b>Só validação dos XMLs:</b> ${files}, sem conferir com as vendas.`;
}
$('xmlFiles').onchange = renderUploadFiles;
$('reportFile').onchange = renderUploadFiles;
document.querySelector('.vx').addEventListener('click', event => {
    const button = event.target.closest('[data-clear]');
    if (!button) return;
    $(button.dataset.clear).value = '';
    renderUploadFiles();
});
for (const zone of document.querySelectorAll('.vx-drop')) {
    for (const type of ['dragenter', 'dragover'])
        zone.addEventListener(type, () => zone.classList.add('is-over'));
    for (const type of ['dragleave', 'drop'])
        zone.addEventListener(type, () => zone.classList.remove('is-over'));
}
renderUploadFiles();
