/* Tema da interface — preferência local, sem alteração de dados fiscais. */
(() => {
    'use strict';
    const KEY = 'NEXFIS-theme';
    const valid = new Set(['light', 'dark']);
    // Tema automático pelo horário local: claro das 06h às 17h59.
    const systemTheme = () => {
        const hour = new Date().getHours();
        return hour >= 6 && hour < 18 ? 'light' : 'dark';
    };
    let preference = systemTheme();
    try {
        const saved = window.localStorage.getItem(KEY);
        if (valid.has(saved)) preference = saved;
    } catch (_) {
        /* Navegação privada: mantém preferência nesta sessão. */
    }

    const apply = () => {
        const resolved = preference === 'system' ? systemTheme() : preference;
        document.documentElement.dataset.theme = resolved;
        document.documentElement.dataset.themePreference = preference;
        document.documentElement.style.colorScheme = resolved;
        document.documentElement.classList.toggle('nexfis-system-theme', preference === 'system');
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.content = resolved === 'dark' ? '#07080a' : '#f3f6f8';
        const toggle = document.getElementById('headerThemeButton');
        if (toggle) {
            toggle.setAttribute('aria-pressed', String(resolved === 'dark'));
            toggle.setAttribute(
                'aria-label',
                resolved === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro'
            );
            toggle.title = resolved === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro';
        }
    };

    apply();
    const initialize = () => {
        const toggle = document.getElementById('headerThemeButton');
        const settings = document.getElementById('headerSettingsButton');
        function choose(value) {
            if (!valid.has(value)) return;
            preference = value;
            try {
                window.localStorage.setItem(KEY, value);
            } catch (_) {}
            apply();
        }
        toggle?.addEventListener('click', () =>
            choose(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark')
        );
        settings?.addEventListener('click', () =>
            document.querySelector('[data-page="configuracoes"]')?.click()
        );
        document.querySelectorAll('[data-settings-theme]').forEach(button => {
            button.addEventListener('click', () => choose(button.dataset.settingsTheme));
        });
        apply();
    };
    if (document.readyState === 'loading')
        document.addEventListener('DOMContentLoaded', initialize, { once: true });
    else initialize();
})();
