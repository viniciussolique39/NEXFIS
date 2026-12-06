(() => {
    'use strict';
    const button = document.getElementById('nexfisMenuToggle');
    const menu = document.getElementById('nexfisSidebar');
    const backdrop = document.getElementById('nexfisMenuBackdrop');
    if (!button || !menu || !backdrop) return;

    const hoverDesktop = () =>
        window.matchMedia('(min-width: 761px) and (hover: hover) and (pointer: fine)').matches;
    let opened = false;
    const setOpen = value => {
        opened = !!value;
        document.body.classList.toggle('nexfis-menu-open', opened);
        button.setAttribute('aria-expanded', String(opened));
        button.setAttribute('aria-label', opened ? 'Fechar menu' : 'Abrir menu');
        backdrop.hidden = !opened || hoverDesktop();
    };
    const insideControls = element => !!element && (button.contains(element) || menu.contains(element));
    const leave = event => {
        if (hoverDesktop() && !insideControls(event.relatedTarget)) setOpen(false);
    };

    button.addEventListener('mouseenter', () => {
        if (hoverDesktop()) setOpen(true);
    });
    menu.addEventListener('mouseenter', () => {
        if (hoverDesktop()) setOpen(true);
    });
    button.addEventListener('mouseleave', leave);
    menu.addEventListener('mouseleave', leave);

    button.addEventListener('click', () => {
        if (hoverDesktop()) setOpen(!opened);
        else setOpen(!opened);
    });
    backdrop.addEventListener('click', () => setOpen(false));
    document.addEventListener('pointerdown', event => {
        if (opened && !insideControls(event.target)) setOpen(false);
    });
    menu.querySelectorAll('[data-page], a.nav').forEach(item =>
        item.addEventListener('click', () => setOpen(false))
    );
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && opened) {
            setOpen(false);
            button.focus();
        }
    });
    window.addEventListener('resize', () => setOpen(false));
    setOpen(false);
})();
