// Configurações › Celulares conectados: lista e desconecta celulares que recebem notificações.
(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const esc = value =>
        String(value ?? '').replace(
            /[&<>"']/g,
            c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
        );
    const when = iso => {
        if (!iso) return 'ainda não';
        const d = new Date(iso);
        return isNaN(d) ? '—' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    };
    const status = text => {
        if ($('cfgCelularesStatus')) $('cfgCelularesStatus').textContent = text;
    };

    async function load() {
        if (!$('cfgCelularesRows')) return;
        try {
            const response = await fetch('/api/dispositivos', { cache: 'no-store' });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Não foi possível listar os celulares.');
            const list = data.dispositivos || [];
            $('cfgCelularesPessoa').hidden = !data.todos;
            $('cfgCelularesTable').hidden = !list.length;
            $('cfgCelularesEmpty').hidden = Boolean(list.length);
            $('cfgCelularesRows').innerHTML = list
                .map(
                    d =>
                        `<tr><td><div class="cf-device"><span class="cf-device-icon" aria-hidden="true">📱</span><div><b>${esc(d.nome)}</b></div></div></td>` +
                        (data.todos
                            ? `<td>${esc(d.nomeUsuario)}<small class="cf-muted"> · ${esc(d.usuario)}</small></td>`
                            : '') +
                        `<td class="cf-muted">${esc(when(d.criadoEm))}</td><td class="cf-muted">${esc(when(d.ultimoUso))}</td>` +
                        `<td><button type="button" class="outline cf-danger" data-device="${esc(d.id)}" data-name="${esc(d.nome)}">Desconectar</button></td></tr>`
                )
                .join('');
            status('');
        } catch (error) {
            status(error.message);
        }
    }

    document.addEventListener('click', async event => {
        const button = event.target.closest('button[data-device]');
        if (!button) return;
        if (!confirm(`Desconectar "${button.dataset.name}"? Ele para de receber as notificações do NEXFIS.`))
            return;
        button.disabled = true;
        try {
            const response = await fetch('/api/dispositivos/' + encodeURIComponent(button.dataset.device), {
                method: 'DELETE',
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data.error || 'Não foi possível desconectar.');
            status(`"${button.dataset.name}" foi desconectado.`);
            await load();
        } catch (error) {
            button.disabled = false;
            status(error.message);
        }
    });

    window.nexfisLoadDevices = load;
    window.addEventListener('nexfis:login', load);
})();
