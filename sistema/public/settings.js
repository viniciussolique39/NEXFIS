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
            display('cfgAddress', `http://localhost:${data.port}`);
            display('cfgVersion', data.build || data.version || 'Não disponível');
            display('cfgDatabase', (data.database || 'NEXFIS.db') + ' · SQLite');
            const seconds = Number(data.uptimeSeconds) || 0;
            display('cfgUptime', `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}min`);
        } catch (error) {
            display('cfgStatus', error.message);
        }
        syncTheme();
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
        new MutationObserver(syncTheme).observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['data-theme-preference'],
        });
    });
    window.nexfisLoadSettings = load;
})();
