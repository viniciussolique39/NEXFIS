(() => {
'use strict';
const btn = document.getElementById('nexfisMenuToggle');
const panel = document.getElementById('nexfisSidebar');
const shade = document.getElementById('nexfisMenuBackdrop');
if (!btn || !panel || !shade) return;

const desktopHover = () => window.matchMedia('(min-width: 761px) and (hover: hover) and (pointer: fine)').matches;
const isOpen = () => document.body.classList.contains('nexfis-menu-open');
function setOpen(open) {
  document.body.classList.toggle('nexfis-menu-open', open);
  btn.setAttribute('aria-expanded', String(open));
  btn.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
  shade.hidden = !open || desktopHover();
}
function outsideMenu(target) {
  return !panel.contains(target) && !btn.contains(target);
}

// Desktop: hovering opens; leaving both the button and the menu closes,
// even when the menu was opened by clicking the button.
btn.addEventListener('mouseenter', () => { if (desktopHover()) setOpen(true); });
panel.addEventListener('mouseenter', () => { if (desktopHover()) setOpen(true); });
function leave(e) {
  if (desktopHover() && outsideMenu(e.relatedTarget)) setOpen(false);
}
btn.addEventListener('mouseleave', leave);
panel.addEventListener('mouseleave', leave);

btn.addEventListener('click', () => {
  if (desktopHover()) setOpen(true);
  else setOpen(!isOpen());
});
shade.addEventListener('click', () => setOpen(false));
document.addEventListener('pointerdown', e => {
  if (isOpen() && outsideMenu(e.target)) setOpen(false);
});
panel.querySelectorAll('[data-page]').forEach(el => el.addEventListener('click', () => setOpen(false)));
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && isOpen()) {
    setOpen(false);
    btn.focus();
  }
});
window.addEventListener('resize', () => {
  if (isOpen()) setOpen(false);
  else shade.hidden = true;
});
})();