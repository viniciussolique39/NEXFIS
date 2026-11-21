/* Tema da interface NEXFIS: alternância automática pelo horário local. */
(() => {
  'use strict';
  const KEY = 'NEXFIS-theme';
  const valid = new Set(['system', 'light', 'dark']);
  // Das 06h às 17h59 usa o tema claro; das 18h às 05h59, o escuro.
  const systemTheme = () => {
    const hour = new Date().getHours();
    return hour >= 6 && hour < 18 ? 'light' : 'dark';
  };
  let preference = 'system';
  try {
    const saved = window.localStorage.getItem(KEY);
    if (valid.has(saved)) preference = saved;
  } catch (_) {}

  const apply = () => {
    const resolved = preference === 'system' ? systemTheme() : preference;
    document.documentElement.dataset.theme = resolved;
    document.documentElement.dataset.themePreference = preference;
    document.documentElement.style.colorScheme = resolved;
    document.documentElement.classList.toggle('nexfis-system-theme', preference === 'system');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = resolved === 'dark' ? '#07080a' : '#f3f6f8';
    const select = document.getElementById('themeSelect');
    if (select && select.value !== preference) select.value = preference;
  };

  apply();
  const initialize = () => {
    const select = document.getElementById('themeSelect');
    const widget = document.getElementById('themeDropdown');
    const trigger = document.getElementById('themeTrigger');
    const menu = document.getElementById('themeOptions');
    const label = document.getElementById('themeLabel');
    if (!select || !widget || !trigger || !menu || !label) return;
    const options = [...menu.querySelectorAll('button[data-value]')];
    function sync() {
      select.value = preference;
      label.textContent = select.selectedOptions[0]?.textContent || 'De acordo com o sistema';
      options.forEach(option => option.setAttribute('aria-selected', String(option.dataset.value === preference)));
    }
    function close() {
      menu.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      widget.classList.remove('is-open');
    }
    function open() {
      menu.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      widget.classList.add('is-open');
      (options.find(option => option.dataset.value === preference) || options[0]).focus();
    }
    function choose(value) {
      if (!valid.has(value)) return;
      preference = value;
      try { window.localStorage.setItem(KEY, preference); } catch (_) {}
      apply(); sync(); close(); trigger.focus();
    }
    trigger.addEventListener('click', () => menu.hidden ? open() : close());
    options.forEach((option, index) => {
      option.addEventListener('click', () => choose(option.dataset.value));
      option.addEventListener('keydown', event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          options[(index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length].focus();
        } else if (event.key === 'Home') { event.preventDefault(); options[0].focus(); }
        else if (event.key === 'End') { event.preventDefault(); options[options.length - 1].focus(); }
        else if (event.key === 'Escape') { event.preventDefault(); close(); trigger.focus(); }
      });
    });
    document.addEventListener('pointerdown', event => { if (!widget.contains(event.target)) close(); });
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && !menu.hidden) { close(); trigger.focus(); } });
    select.addEventListener('change', () => choose(select.value));
    sync();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
  else initialize();
  const refreshSystemTheme = () => { if (preference === 'system') apply(); };
  // Atualiza também quando a página permanece aberta na mudança de horário.
  window.setInterval(refreshSystemTheme, 30 * 1000);
  window.addEventListener('storage', event => {
    if (event.key !== KEY) return;
    preference = valid.has(event.newValue) ? event.newValue : 'system';
    apply();
  });
  window.addEventListener('pageshow', refreshSystemTheme);
  window.addEventListener('focus', refreshSystemTheme);
  window.addEventListener('online', refreshSystemTheme);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshSystemTheme(); });
})();
