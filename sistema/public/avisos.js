// Avisos do NEXFIS no portal (sininho do topo): validações concluídas e, para administradores,
// alertas de segurança. São os mesmos avisos que o app do celular recebe.
// - Consulta o servidor a cada minuto sem renovar a sessão (cabeçalho X-NEXFIS-Background).
// - Aviso na área de trabalho (Notification API) quando o navegador permite: só em
//   localhost/HTTPS, ou seja, no computador onde o NEXFIS roda.
(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const INTERVALO_MS = 60 * 1000;
    const esc = value =>
        String(value ?? '').replace(
            /[&<>"']/g,
            c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
        );
    const storage = {
        get(key) {
            try {
                return localStorage.getItem(key);
            } catch {
                return null;
            }
        },
        set(key, value) {
            try {
                localStorage.setItem(key, value);
            } catch {}
        },
    };
    const ICONS = {
        ok: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></svg>',
        atencao:
            '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8v5"/><path d="M12 16.5h.01"/><path d="M10.3 3.9 2.4 17.7A2 2 0 0 0 4.1 20.7h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/></svg>',
        erro: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
        seguranca:
            '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/></svg>',
    };

    let itens = [];
    let cursor = null;
    let usuario = null;
    let timer = null;

    const chaveLidos = () => 'nexfis.avisos.lidos.' + usuario;
    const lidos = () => Number(storage.get(chaveLidos())) || 0;
    const desktopLigado = () => storage.get('nexfis.avisos.desktop.' + usuario) === '1';

    function quando(iso) {
        const data = new Date(iso);
        if (isNaN(data)) return '';
        const minutos = Math.round((Date.now() - data) / 60000);
        if (minutos < 1) return 'agora';
        if (minutos < 60) return `há ${minutos} min`;
        if (minutos < 24 * 60) return `há ${Math.round(minutos / 60)} h`;
        return data.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    }

    function render() {
        const marcador = lidos();
        const novos = itens.filter(item => item.seq > marcador).length;
        $('avisosCount').hidden = !novos;
        $('avisosCount').textContent = novos > 9 ? '9+' : String(novos);
        $('avisosButton').setAttribute('aria-label', novos ? `Avisos: ${novos} novo(s)` : 'Avisos');
        $('avisosVazio').hidden = Boolean(itens.length);
        $('avisosLista').innerHTML = itens
            .map(
                item =>
                    `<li><button type="button" class="av-item${item.seq > marcador ? ' is-new' : ''}" data-tone="${esc(item.tipo)}"${
                        item.validacao ? ` data-validacao="${esc(item.validacao)}"` : ''
                    }><span class="av-icon" aria-hidden="true">${ICONS[item.tipo] || '•'}</span><span class="av-text"><b>${esc(
                        item.titulo
                    )}</b><span>${esc(item.texto)}</span><small>${esc(quando(item.quando))}${
                        item.validacao ? ' · abrir resultados' : ''
                    }</small></span></button></li>`
            )
            .join('');
        renderDesktop();
    }

    function renderDesktop() {
        const box = $('avisosDesktop');
        // Dentro do app do celular: os avisos chegam como notificação do próprio celular.
        if (window.NexfisApp) {
            box.innerHTML = '<small>No celular, os avisos chegam como notificação: no app, toque em ⋯ › Notificações.</small>';
            return;
        }
        if (!('Notification' in window) || !window.isSecureContext) {
            box.innerHTML =
                '<small>Avisos na área de trabalho só funcionam no computador do NEXFIS (endereço localhost).</small>';
            return;
        }
        if (Notification.permission === 'denied') {
            box.innerHTML =
                '<small>O navegador bloqueou os avisos na área de trabalho. Libere nas configurações do site.</small>';
            return;
        }
        const ligado = desktopLigado() && Notification.permission === 'granted';
        box.innerHTML = `<label class="av-switch"><input type="checkbox" id="avisosDesktopToggle"${
            ligado ? ' checked' : ''
        }><span>Mostrar também na área de trabalho</span></label>`;
    }

    function marcarLidos() {
        const maior = itens.reduce((max, item) => Math.max(max, item.seq), lidos());
        storage.set(chaveLidos(), String(maior));
        render();
    }

    async function buscar() {
        if (!usuario || window.nexfisCurrentUser?.()?.usuario !== usuario) return;
        const primeira = cursor === null;
        try {
            const response = await fetch('/api/notificacoes' + (primeira ? '' : '?desde=' + cursor), {
                cache: 'no-store',
                headers: { 'X-NEXFIS-Background': '1' },
            });
            if (!response.ok) return;
            const data = await response.json();
            const novos = (data.itens || []).filter(item => !itens.some(atual => atual.seq === item.seq));
            cursor = data.cursor;
            if (!novos.length) return render();
            itens = [...novos, ...itens].sort((a, b) => b.seq - a.seq).slice(0, 40);
            render();
            if (!primeira) mostrarNaAreaDeTrabalho(novos);
        } catch {
            // Servidor fora do ar por um instante: tenta de novo no próximo minuto.
        }
    }

    function mostrarNaAreaDeTrabalho(novos) {
        if (!desktopLigado() || !window.isSecureContext || Notification.permission !== 'granted') return;
        for (const item of novos.slice(0, 3)) {
            const aviso = new Notification(item.titulo, {
                body: item.texto,
                tag: 'nexfis-' + item.seq,
                icon: '/nexfis-logo.svg',
            });
            aviso.onclick = () => {
                window.focus();
                abrir(item);
                aviso.close();
            };
        }
    }

    function abrir(item) {
        if (item?.validacao) location.hash = 'validacao=' + item.validacao;
    }

    function fechar() {
        $('avisosPanel').hidden = true;
        $('avisosButton').setAttribute('aria-expanded', 'false');
    }

    function iniciar(event) {
        const atual = window.nexfisCurrentUser?.();
        if (!atual?.usuario || !$('avisosButton')) return;
        if (usuario !== atual.usuario) {
            usuario = atual.usuario;
            itens = [];
            cursor = null;
        }
        buscar();
        clearInterval(timer);
        timer = setInterval(buscar, INTERVALO_MS);
    }

    document.addEventListener('click', async event => {
        if (event.target.closest('#avisosButton')) {
            const aberto = !$('avisosPanel').hidden;
            if (aberto) return fechar();
            $('avisosPanel').hidden = false;
            $('avisosButton').setAttribute('aria-expanded', 'true');
            render();
            return;
        }
        if (event.target.closest('#avisosLerTodos')) return marcarLidos();
        const item = event.target.closest('.av-item');
        if (item) {
            marcarLidos();
            fechar();
            if (item.dataset.validacao) abrir({ validacao: item.dataset.validacao });
            return;
        }
        if (!event.target.closest('#avisos') && !$('avisosPanel')?.hidden) fechar();
    });

    document.addEventListener('change', async event => {
        if (event.target.id !== 'avisosDesktopToggle') return;
        if (!event.target.checked) {
            storage.set('nexfis.avisos.desktop.' + usuario, '0');
            return renderDesktop();
        }
        const permissao = await Notification.requestPermission();
        storage.set('nexfis.avisos.desktop.' + usuario, permissao === 'granted' ? '1' : '0');
        renderDesktop();
    });

    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !$('avisosPanel')?.hidden) {
            fechar();
            $('avisosButton').focus();
        }
    });

    window.addEventListener('nexfis:login', iniciar);
    if (window.nexfisCurrentUser?.()) iniciar();
})();
