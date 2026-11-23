// NEXFIS: bootstrap

// Trata sessão expirada inclusive em chamadas diretas que não passam pelo cliente de API.
const nativeFetch = window.fetch.bind(window);
window.fetch = async (...args) => {
    const response = await nativeFetch(...args);
    const url = String(args[0]?.url || args[0] || '');
    if (response.status === 401 && url.startsWith('/api/') && !url.startsWith('/api/auth/')) {
        const overlay = document.getElementById('authOverlay');
        if (overlay) { overlay.hidden = false; const hint = document.getElementById('authHint'); if (hint) hint.textContent = 'Sessão expirada. Entre novamente para continuar.'; }
    }
    return response;
};
const $ = id => document.getElementById(id);
let results = [], lastValidationId = null;
const fmt = n => n == null ? '—' : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Navegação centralizada: cada página carrega seus dados somente ao ser aberta.
const PAGE_LABELS = {
    dashboard: 'Visão geral',
    validacao: 'Validar documentos',
    historico: 'Histórico',
    empresas: 'Empresas',
    auditoria: 'Log de consultas',
    configuracoes: 'Configurações'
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
        empresas: () => window.nexfisLoadCompanies?.(),
        auditoria: loadAudit,
        configuracoes: () => window.nexfisLoadSettings?.()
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
    button.setAttribute('aria-busy','true');
    try {
        await load();
    } catch (error) {
        console.error('Erro ao atualizar dados:',error);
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
        }
    };
    if (refreshers[active]) return refreshButton(headerRefreshButton,refreshers[active]);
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
async function loadCumulativeStats() {
    try {
        const response = await fetch('/api/stats/cumulative', { cache: 'no-store' });
        if (!response.ok) throw new Error('Falha ao carregar os indicadores');
        const totals = await response.json();
        const number = new Intl.NumberFormat('pt-BR');
        for (const [id, value] of Object.entries({
            sTotal: totals.total, sOk: totals.ok,
            sMissing: totals.faltantes, sBad: totals.inconsistencias
        })) $(id).textContent = number.format(value || 0);
        const note = $('cumulativeNote');
        if (note) note.textContent = `${number.format(totals.validacoes)} conferência(s) no histórico · ${number.format(totals.processadosSemConciliacao || 0)} XML(s) processados sem conciliação`; 
    } catch (error) {
        const note = $('cumulativeNote');
        if (note) note.textContent = 'Não foi possível carregar os totais históricos. Atualize a página.';
        console.error(error);
    }
}
async function loadRecentValidations() {
    const body = $('overviewRecentBody');
    if (!body) return;
    try {
        const response = await fetch('/api/search/history?offset=0&limit=5', { cache: 'no-store' });
        if (!response.ok) throw new Error('Não foi possível carregar as validações.');
        const data = await response.json();
        const rows = Array.isArray(data.items) ? data.items : [];
        body.innerHTML = rows.map(item => {
            const summary = item.resumo || {};
            const date = new Date(item.data);
            const when = Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('pt-BR');
            const total = Number(summary.total) || 0;
            const bad = (Number(summary.divergentes) || 0) + (Number(summary.erros) || 0);
            const missing = Number(summary.faltantes) || 0;
            const result = summary.conciliacaoRealizada !== true ? 'Sem conciliação' : bad ? 'Inconsistências' : missing ? 'Faltantes' : 'Conforme';
            return `<tr><td>${esc(when)}</td><td>${esc(item.relatorio || 'Sem relatório')}</td><td>${total}</td><td>${esc(result)}</td></tr>`;
        }).join('') || '<tr><td colspan="4">Nenhuma validação registrada.</td></tr>';
    } catch (error) {
        body.innerHTML = `<tr><td colspan="4">${esc(error.message)}</td></tr>`;
    }
}
async function loadOverview() {
    await Promise.all([loadCumulativeStats(), loadRecentValidations()]);
}
const recentToggle = $('overviewRecentToggle');
const recentContent = $('overviewRecentContent');
recentToggle.onclick = () => {
    const expanded = recentToggle.getAttribute('aria-expanded') !== 'true';
    recentToggle.setAttribute('aria-expanded', String(expanded));
    recentContent.hidden = !expanded;
    recentToggle.textContent = expanded ? 'Ocultar recentes ▴' : 'Exibir recentes ▾';
};
$('overviewHistory').onclick = () => page('historico');
$('heroStart').onclick = () => page('validacao');
$('xmlFiles').onchange = e => $('xmlInfo').textContent = e.target.files.length ? `${e.target.files.length} arquivo(s) selecionado(s): ${[...e.target.files].slice(0, 3).map(f => f.name).join(', ')}` : 'Nenhum arquivo selecionado';
$('reportFile').onchange = e => $('reportInfo').textContent = e.target.files[0]?.name || 'Sem relatório — validar somente XMLs';
