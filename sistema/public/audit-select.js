(() => {
    const root = document.getElementById('auditModeDropdown');
    const select = document.getElementById('auditPdfMode');
    const trigger = document.getElementById('auditModeTrigger');
    const menu = document.getElementById('auditModeOptions');
    if (!root || !select || !trigger || !menu) return;
    const options = Array.from(menu.querySelectorAll('[data-audit-mode]'));
    function close() {
        menu.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
    }
    function open() {
        menu.hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
    }
    function sync() {
        const chosen = options.find(option => option.dataset.auditMode === select.value);
        if (chosen) trigger.firstChild.textContent = chosen.textContent + ' ';
        options.forEach(option =>
            option.setAttribute('aria-selected', String(option.dataset.auditMode === select.value))
        );
    }
    trigger.addEventListener('click', () => (menu.hidden ? open() : close()));
    options.forEach(option =>
        option.addEventListener('click', () => {
            select.value = option.dataset.auditMode;
            select.dispatchEvent(new Event('change', { bubbles: true }));
            sync();
            close();
            trigger.focus();
        })
    );
    document.addEventListener('click', event => {
        if (!root.contains(event.target)) close();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') close();
        if ((event.key === 'Enter' || event.key === ' ') && document.activeElement === trigger) {
            event.preventDefault();
            menu.hidden ? open() : close();
        }
    });
    select.addEventListener('change', sync);
    sync();
})();
