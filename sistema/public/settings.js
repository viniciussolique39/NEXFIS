(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const display = (id, value) => {
        const el = $(id);
        if (el) el.textContent = String(value);
    };
    async function load() {
        display('cfgStatus', '');
        try {
            const response = await fetch('/api/system/info', {
                credentials: 'same-origin',
                cache: 'no-store',
            });
            if (!response.ok) throw new Error('Não foi possível consultar as informações do servidor.');
            const data = await response.json();
            display('cfgHostname', data.hostname || 'Não disponível');
            display('cfgPort', data.port);
            // No celular (rede de casa) mostra o endereço que o app usa, não o localhost do PC.
            display(
                'cfgAddress',
                ['localhost', '127.0.0.1'].includes(location.hostname) ? `http://localhost:${data.port}` : location.origin
            );
            display('cfgVersion', data.build || data.version || 'Não disponível');
            display('cfgAppVersion', data.app ? `${data.app} (publicado para os celulares)` : 'Nenhuma versão publicada');
            display('cfgDatabase', (data.database || 'NEXFIS.db') + ' · SQLite');
            const seconds = Number(data.uptimeSeconds) || 0;
            display('cfgUptime', `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}min`);
        } catch (error) {
            display('cfgStatus', error.message);
        }
        syncTheme();
        window.nexfisLoadDevices?.();
    }
    function syncTheme() {
        const selected = document.documentElement.dataset.themePreference || 'light';
        document.querySelectorAll('[data-settings-theme]').forEach(button => {
            const active = button.dataset.settingsTheme === selected;
            button.classList.toggle('selected', active);
            button.setAttribute('aria-pressed', String(active));
        });
    }
    document.addEventListener('DOMContentLoaded', () => {
        $('cfgRefresh')?.addEventListener('click', event => refreshButton(event.currentTarget, load));
        $('cfgOpenLogs')?.addEventListener('click', () => {
            const button = document.getElementById('headerLogsButton');
            if (button) button.click();
            else display('cfgStatus', 'Não foi possível abrir o log de consultas.');
        });
        $('restoreBackupFile')?.addEventListener('change', event => {
            const file = event.currentTarget.files[0];
            display('cfgRestoreName', file ? file.name : 'Nenhum arquivo escolhido');
        });
        // Rolagem suave até a seção escolhida no menu lateral, sem mudar o endereço da página.
        document.querySelector('.cf-nav')?.addEventListener('click', event => {
            const link = event.target.closest('a[href^="#"]');
            if (!link) return;
            event.preventDefault();
            document
                .querySelector(link.getAttribute('href'))
                ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        new MutationObserver(syncTheme).observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['data-theme-preference'],
        });
    });
    window.nexfisLoadSettings = load;
})();
