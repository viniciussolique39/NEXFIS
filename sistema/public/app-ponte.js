// Ponte com o app do celular: arquivos compartilhados com o NEXFIS (WhatsApp, e-mail...).
// O app chama window.nexfisAppRecebido({xml, relatorio, ignorados}) com os nomes dos arquivos.
// Os botões abaixo abrem o seletor de arquivos da página; o app responde a ele entregando os
// arquivos recebidos, sem a pessoa precisar procurá-los no celular.
(() => {
    'use strict';
    const esc = value =>
        String(value ?? '').replace(
            /[&<>"']/g,
            c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
        );
    const lista = nomes =>
        nomes.length > 3
            ? `${nomes.slice(0, 3).map(esc).join(', ')} e mais ${nomes.length - 3}`
            : nomes.map(esc).join(', ');
    let pendente = null;

    function mostrar() {
        if (!pendente || !window.nexfisCurrentUser?.()) return;
        const dados = pendente;
        pendente = null;
        if (typeof page === 'function') page('validacao');
        document.getElementById('apBanner')?.remove();
        const xml = dados.xml || [];
        const relatorio = dados.relatorio || [];
        const ignorados = dados.ignorados || [];
        const banner = document.createElement('section');
        banner.id = 'apBanner';
        banner.className = 'ap-banner';
        banner.setAttribute('role', 'status');
        banner.innerHTML =
            `<div class="ap-head"><b>Arquivos recebidos no celular</b><button type="button" class="ap-close" aria-label="Fechar">×</button></div>` +
            (xml.length
                ? `<div class="ap-row" data-grupo="xml"><span><b>${xml.length} ${xml.length === 1 ? 'arquivo de notas' : 'arquivos de notas'}</b><small>${lista(xml)}</small></span><button type="button" data-input="xmlFiles">Adicionar às notas</button></div>`
                : '') +
            (relatorio.length
                ? `<div class="ap-row" data-grupo="relatorio"><span><b>Relatório</b><small>${lista(relatorio)}</small></span><button type="button" data-input="reportFile">Usar como relatório</button></div>`
                : '') +
            (ignorados.length
                ? `<p class="ap-note">Não usados (formato não aceito): ${lista(ignorados)}</p>`
                : '');
        document.querySelector('#validacao .vx-heading')?.after(banner);
        banner.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }

    document.addEventListener('click', event => {
        if (event.target.closest('.ap-close')) return document.getElementById('apBanner')?.remove();
        const botao = event.target.closest('.ap-banner [data-input]');
        if (!botao) return;
        const input = document.getElementById(botao.dataset.input);
        // Clique da própria pessoa: o seletor abre e o app entrega os arquivos recebidos.
        input?.click();
        const linha = botao.closest('.ap-row');
        input?.addEventListener(
            'change',
            () => {
                if (!input.files.length) return;
                linha?.remove();
                const banner = document.getElementById('apBanner');
                if (banner && !banner.querySelector('.ap-row')) banner.remove();
            },
            { once: true }
        );
    });

    window.nexfisAppRecebido = dados => {
        pendente = dados;
        mostrar();
    };
    window.addEventListener('nexfis:login', mostrar);
})();
