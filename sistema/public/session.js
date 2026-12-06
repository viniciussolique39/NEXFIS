// Auditoria: apresentação dos registros sem modificar os dados originais.
let auditEvents = [];
let auditPage = 0;
const auditPageSize = 15;
let auditFiltered = [];
const auditNames = {
    EXPORT_XLSX: 'Exportação XLSX',
    AUDIT_VIEW: 'Consulta de auditoria',
    BACKUP_EXPORTED: 'Backup exportado',
    AUDIT_PDF_EXPORT: 'Exportação PDF',
    LOGIN: 'Acesso ao sistema',
    VALIDATION: 'Validação de documentos',
    VALIDATION_STARTED: 'Validação iniciada',
    VALIDATION_COMPLETED: 'Validação concluída',
    VALIDATION_HISTORY_VIEW: 'Consulta de histórico',
    EXPORT_CSV: 'Exportação CSV',
};
function auditSummary(x) {
    const d = x.detail && typeof x.detail === 'object' ? x.detail : {};
    if (typeof d.count === 'number') return `${d.count} registros`;
    if (typeof d.files === 'number') return `${d.files} arquivos`;
    if (typeof d.limit === 'number') return `${d.limit} registros consultados`;
    return 'Registro de atividade';
}
function auditDate(x) {
    const d = new Date(x.time);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR');
}
function renderAudit() {
    const list = document.getElementById('auditBody');
    if (!list) return;
    const type = document.getElementById('auditType').value;
    const start = document.getElementById('auditStart').value;
    const end = document.getElementById('auditEnd').value;
    const query = document.getElementById('auditSearch').value.trim().toLocaleLowerCase('pt-BR');
    auditFiltered = auditEvents
        .map((x, index) => ({ ...x, _auditIndex: index }))
        .filter(x => {
            const date = new Date(x.time);
            const day = Number.isNaN(date.getTime())
                ? ''
                : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
            if (type && x.action !== type) return false;
            if (start && (!day || day < start)) return false;
            if (end && (!day || day > end)) return false;
            if (
                query &&
                ![x.action, auditNames[x.action], x.user, x.ip, JSON.stringify(x.detail ?? {})]
                    .join(' ')
                    .toLocaleLowerCase('pt-BR')
                    .includes(query)
            )
                return false;
            return true;
        });
    const pages = Math.max(1, Math.ceil(auditFiltered.length / auditPageSize));
    auditPage = Math.min(auditPage, pages - 1);
    const offset = auditPage * auditPageSize;
    list.innerHTML =
        auditFiltered
            .slice(offset, offset + auditPageSize)
            .map(
                x =>
                    `<tr><td>${esc(auditDate(x))}</td><td>${esc(String(x.user || '—'))}<small>${esc(String(x.ip || ''))}</small></td><td><span class="audit-type-chip">${esc(auditNames[x.action] || String(x.action || 'Atividade').replace(/_/g, ' '))}</span></td><td>${esc(auditSummary(x))}</td><td><button type="button" class="outline audit-detail-button" data-audit-index="${x._auditIndex}">Detalhes</button></td></tr>`
            )
            .join('') ||
        '<tr><td colspan="5" class="audit-empty">Nenhuma atividade encontrada para os filtros selecionados.</td></tr>';
    document.getElementById('auditCount').textContent = auditFiltered.length
        ? `Exibindo ${offset + 1} a ${Math.min(offset + auditPageSize, auditFiltered.length)} de ${auditFiltered.length} registros`
        : '0 registros';
    document.getElementById('auditPage').textContent = `Pág. ${auditPage + 1} de ${pages}`;
    document.getElementById('auditPrev').disabled = auditPage === 0;
    document.getElementById('auditMore').disabled = auditPage >= pages - 1;
}
async function loadAudit() {
    const status = document.getElementById('auditStatus');
    try {
        const r = await fetch('/api/audit?limit=500');
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const logs = await r.json();
        if (!Array.isArray(logs)) throw new Error('Resposta inválida');
        auditEvents = logs;
        auditPage = 0;
        const select = document.getElementById('auditType'),
            selected = select.value;
        const types = [...new Set(logs.map(x => x.action).filter(Boolean))].sort();
        select.innerHTML =
            '<option value="">Todos os tipos</option>' +
            types
                .map(t => `<option value="${esc(t)}">${esc(auditNames[t] || t.replace(/_/g, ' '))}</option>`)
                .join('');
        select.value = types.includes(selected) ? selected : '';
        status.textContent = '';
        renderAudit();
    } catch (e) {
        status.textContent = 'Falha ao consultar logs: ' + e.message;
    }
}
['auditType', 'auditStart', 'auditEnd', 'auditSearch'].forEach(id =>
    document.getElementById(id).addEventListener(id === 'auditSearch' ? 'input' : 'change', () => {
        auditPage = 0;
        renderAudit();
    })
);
document.getElementById('auditClear').addEventListener('click', () => {
    ['auditType', 'auditStart', 'auditEnd', 'auditSearch'].forEach(
        id => (document.getElementById(id).value = '')
    );
    auditPage = 0;
    renderAudit();
});
document
    .getElementById('auditRefresh')
    .addEventListener('click', event => refreshButton(event.currentTarget, loadAudit));
document.getElementById('auditPrev').addEventListener('click', () => {
    if (auditPage > 0) {
        auditPage--;
        renderAudit();
    }
});
document.getElementById('auditBody').addEventListener('click', e => {
    const btn = e.target.closest('[data-audit-index]');
    if (!btn) return;
    const x = auditEvents[Number(btn.dataset.auditIndex)];
    if (!x) return;
    const rows = [
        ['Data / hora', new Date(x.time).toLocaleString('pt-BR')],
        ['Usuário', x.user],
        ['Ação original', x.action],
        ['IP', x.ip],
        ['Detalhes JSON', JSON.stringify(x.detail, null, 2)],
        ['Hash SHA-256', x.hash],
    ];
    document.getElementById('auditDetailsContent').innerHTML = rows
        .map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(String(v ?? ''))}</dd>`)
        .join('');
    document.getElementById('auditDetails').showModal();
});
document.getElementById('auditMore').addEventListener('click', () => {
    if ((auditPage + 1) * auditPageSize < auditFiltered.length) {
        auditPage++;
        renderAudit();
    }
});
document
    .getElementById('auditDetailsClose')
    .addEventListener('click', () => document.getElementById('auditDetails').close());
document.getElementById('auditDetails').addEventListener('click', e => {
    if (e.target === e.currentTarget) e.currentTarget.close();
});
document.getElementById('verifyAudit').onclick = async () => {
    const status = document.getElementById('auditStatus');
    status.textContent = 'Verificando integridade...';
    try {
        const r = await fetch('/api/audit/verify');
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = await r.json();
        status.textContent = d.valid
            ? `Integridade verificada: ${d.checked} eventos encadeados.`
            : `Falha de integridade após ${d.checked} eventos.`;
    } catch (e) {
        status.textContent = 'Não foi possível verificar a integridade: ' + e.message;
    }
};
// A liberação dos menus por perfil e a primeira carga do painel ficam em auth.js, após o login.
