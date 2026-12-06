// Auditoria: apresentação dos registros sem modificar os dados originais.
let auditEvents = [];
let auditPage = 0;
const auditPageSize = 15;
let auditFiltered = [];
// Nome, tom e resumo de cada tipo de evento, em português. Códigos novos aparecem pelo próprio código.
const AUDIT_EVENTS = {
    AUTH_LOGIN: ['Entrada', 'good'],
    AUTH_LOGIN_FAILED: ['Senha incorreta', 'critical'],
    AUTH_LOGOUT: ['Saída', 'neutral'],
    AUTH_SETUP: ['Configuração inicial', 'info'],
    AUTH_PASSWORD_CHANGED: ['Troca de senha', 'warning'],
    USER_CREATED: ['Conta criada', 'warning'],
    USER_UPDATED: ['Conta alterada', 'warning'],
    VALIDATION_STARTED: ['Validação iniciada', 'info'],
    VALIDATION_COMPLETED: ['Validação concluída', 'info'],
    VALIDATION_FAILED: ['Validação com erro', 'critical'],
    VALIDATION_REUSED: ['Lote repetido', 'neutral'],
    VALIDATION: ['Validação', 'info'],
    VALIDATION_HISTORY_VIEW: ['Validação reaberta', 'neutral'],
    REVIEWED_REPORT_MATCH: ['Diferença revisada', 'info'],
    COMPANY_REPORT_LINKED: ['Relatório vinculado', 'info'],
    EXPORT_XLSX: ['Exportação Excel', 'neutral'],
    EXPORT_CSV: ['Exportação CSV', 'neutral'],
    AUDIT_PDF_EXPORT: ['Relatório em PDF', 'neutral'],
    AUDIT_VIEW: ['Log consultado', 'neutral'],
    LOGIN: ['Entrada', 'good'],
    BACKUP_EXPORTED: ['Backup baixado', 'warning'],
    BACKUP_RESTORED: ['Backup restaurado', 'critical'],
    INTEGRITY_CHECK: ['Verificação de integridade', 'neutral'],
    LGPD_PURGE: ['Expurgo LGPD', 'critical'],
    DEVICE_LINKED: ['Celular conectado', 'warning'],
    DEVICE_REVOKED: ['Celular desconectado', 'neutral'],
};
const auditNames = Object.fromEntries(Object.entries(AUDIT_EVENTS).map(([code, [name]]) => [code, name]));
const auditName = action => auditNames[action] || String(action || 'Atividade').replace(/_/g, ' ');
const auditTone = action => AUDIT_EVENTS[action]?.[1] || 'neutral';
const ROLE_LABELS = { admin: 'administrador', operador: 'operador', auditor: 'auditor' };
function auditSummary(x) {
    const d = x.detail && typeof x.detail === 'object' ? x.detail : {};
    const n = value => Number(value || 0).toLocaleString('pt-BR');
    const plural = (value, one, many) => `${n(value)} ${Number(value) === 1 ? one : many}`;
    switch (x.action) {
        case 'AUTH_LOGIN':
        case 'LOGIN':
            return 'Entrou no sistema';
        case 'DEVICE_LINKED':
            return `Conectou o celular "${d.nome || 'Celular'}" para receber notificações`;
        case 'DEVICE_REVOKED':
            return d.pelo === 'app'
                ? `Desligou as notificações no celular "${d.nome || 'Celular'}"`
                : `Desconectou o celular "${d.nome || 'Celular'}"${d.usuario ? ' de ' + d.usuario : ''}`;
        case 'AUTH_LOGIN_FAILED':
            return d.usuario
                ? `Tentativa de entrar como "${d.usuario}" com senha errada`
                : 'Tentativa de entrar com senha errada';
        case 'AUTH_LOGOUT':
            return 'Saiu do sistema';
        case 'AUTH_SETUP':
            return `Criou o primeiro administrador${d.usuario ? ` (${d.usuario})` : ''}`;
        case 'AUTH_PASSWORD_CHANGED':
            return 'Trocou a própria senha';
        case 'USER_CREATED':
            return `Criou a conta ${d.usuario || ''}${d.perfil ? ` como ${ROLE_LABELS[d.perfil] || d.perfil}` : ''}`;
        case 'USER_UPDATED': {
            const changes = [];
            if (d.perfil) changes.push(`perfil para ${ROLE_LABELS[d.perfil] || d.perfil}`);
            if (d.ativo === false) changes.push('desativou');
            if (d.ativo === true) changes.push('reativou');
            if (d.senhaRedefinida) changes.push('redefiniu a senha');
            return `Conta ${d.usuario || ''}: ${changes.join(', ') || 'alterada'}`;
        }
        case 'VALIDATION_STARTED': {
            const files = Array.isArray(d.files) ? d.files.length : 0;
            return `Enviou ${plural(files, 'arquivo', 'arquivos')}${d.report?.name ? ` com o relatório ${d.report.name}` : ', sem relatório'}`;
        }
        case 'VALIDATION_COMPLETED': {
            const s = d.summary || {};
            const review = (Number(s.divergentes) || 0) + (Number(s.conferir) || 0) + (Number(s.erros) || 0);
            return [
                plural(s.total, 'nota', 'notas'),
                d.reportProcessed ? `${n(s.conformesConciliados ?? s.ok)} conformes` : 'sem relatório',
                review ? `${n(review)} para revisar` : null,
                s.faltantes ? plural(s.faltantes, 'faltante', 'faltantes') : null,
            ]
                .filter(Boolean)
                .join(' · ');
        }
        case 'VALIDATION_FAILED':
            return 'A validação não pôde ser concluída';
        case 'VALIDATION_REUSED':
            return 'O mesmo lote já tinha sido validado; o resultado anterior foi reaproveitado';
        case 'VALIDATION_HISTORY_VIEW':
            return 'Abriu os resultados de uma validação anterior';
        case 'REVIEWED_REPORT_MATCH':
            return 'Revisou uma diferença entre a nota e o relatório';
        case 'COMPANY_REPORT_LINKED':
            return `Vinculou um relatório a ${plural(Array.isArray(d.periodos) ? d.periodos.length : 0, 'mês', 'meses')}`;
        case 'EXPORT_XLSX':
        case 'EXPORT_CSV':
            return `Exportou ${plural(d.count, 'linha', 'linhas')}`;
        case 'AUDIT_PDF_EXPORT':
            return d.filename ? `Gerou ${d.filename}` : 'Gerou o relatório em PDF';
        case 'AUDIT_VIEW':
            return 'Consultou este log';
        case 'BACKUP_EXPORTED':
            return `Baixou um backup com ${plural(d.files, 'arquivo', 'arquivos')}`;
        case 'BACKUP_RESTORED':
            return 'Substituiu os dados por um backup (os dados anteriores foram guardados)';
        case 'INTEGRITY_CHECK':
            return d.valid
                ? 'Trilha íntegra'
                : `${plural(d.invalid, 'registro com problema', 'registros com problema')}`;
        case 'LGPD_PURGE':
            return `Apagou ${plural(d.validacoes, 'validação vencida', 'validações vencidas')} e ${plural(d.arquivos, 'arquivo', 'arquivos')}`;
    }
    if (typeof d.count === 'number') return plural(d.count, 'registro', 'registros');
    if (typeof d.files === 'number') return plural(d.files, 'arquivo', 'arquivos');
    return 'Registro de atividade';
}
function auditWho(x) {
    if (x.action === 'AUTH_LOGIN_FAILED' && (!x.user || x.user === 'LOCAL')) return 'Não identificado';
    return String(x.user || '—');
}
function auditDate(x) {
    const d = new Date(x.time);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR');
}
function auditWhen(x) {
    const d = new Date(x.time);
    if (Number.isNaN(d.getTime())) return '';
    const today = new Date();
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    const sameDay = (a, b) => a.toDateString() === b.toDateString();
    const day = sameDay(d, today) ? 'Hoje' : sameDay(d, yesterday) ? 'Ontem' : d.toLocaleDateString('pt-BR');
    return `<b>${esc(day)}</b><small>${esc(d.toLocaleTimeString('pt-BR'))}</small>`;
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
                ![
                    x.action,
                    auditName(x.action),
                    auditSummary(x),
                    x.user,
                    x.ip,
                    JSON.stringify(x.detail ?? {}),
                ]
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
                    `<tr><td class="lg-when">${auditWhen(x)}</td><td class="lg-who"><b>${esc(auditWho(x))}</b><small>${esc(String(x.ip || ''))}</small></td><td><span class="lg-pill" data-tone="${auditTone(x.action)}">${esc(auditName(x.action))}</span></td><td class="lg-what">${esc(auditSummary(x))}</td><td><button type="button" class="lg-detail" data-audit-index="${x._auditIndex}">Detalhes</button></td></tr>`
            )
            .join('') ||
        '<tr><td colspan="5" class="lg-empty">Nenhum evento encontrado com esses filtros.</td></tr>';
    document.getElementById('auditCount').textContent = auditFiltered.length
        ? `Mostrando ${offset + 1}–${Math.min(offset + auditPageSize, auditFiltered.length)} de ${auditFiltered.length.toLocaleString('pt-BR')} eventos`
        : '';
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
            '<option value="">Todos</option>' +
            types
                .sort((a, b) => auditName(a).localeCompare(auditName(b), 'pt-BR'))
                .map(t => `<option value="${esc(t)}">${esc(auditName(t))}</option>`)
                .join('');
        select.value = types.includes(selected) ? selected : '';
        if (status.dataset.tone !== 'good') status.textContent = '';
        renderAudit();
    } catch (e) {
        status.dataset.tone = 'critical';
        status.textContent = 'Não foi possível carregar o log: ' + e.message;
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
        ['Evento', auditName(x.action)],
        ['O que aconteceu', auditSummary(x)],
        ['Quando', auditDate(x)],
        ['Quem', auditWho(x)],
        ['Endereço (IP)', x.ip],
        ['Código do evento', x.action],
    ];
    document.getElementById('auditDetailsContent').innerHTML =
        rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(String(v ?? '—'))}</dd>`).join('') +
        `<dt>Dados registrados</dt><dd><pre>${esc(JSON.stringify(x.detail ?? {}, null, 2))}</pre></dd>` +
        `<dt>Selo de integridade (SHA-256)</dt><dd class="lg-hash">${esc(String(x.hash || '—'))}</dd>`;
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
    status.dataset.tone = 'neutral';
    status.textContent = 'Verificando a integridade da trilha…';
    try {
        const r = await fetch('/api/audit/verify');
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = await r.json();
        const checked = Number(d.checked || 0).toLocaleString('pt-BR');
        status.dataset.tone = d.valid ? 'good' : 'critical';
        status.textContent = d.valid
            ? `Trilha íntegra: ${checked} eventos conferidos, nenhum alterado ou apagado.`
            : `Atenção: a trilha foi alterada depois do evento ${checked}. Guarde um backup e procure o administrador.`;
    } catch (e) {
        status.dataset.tone = 'critical';
        status.textContent = 'Não foi possível verificar a integridade: ' + e.message;
    }
};
// A liberação dos menus por perfil e a primeira carga do painel ficam em auth.js, após o login.
