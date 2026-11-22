(() => {
'use strict';
const btn=document.getElementById('nexfisMenuToggle'),panel=document.getElementById('nexfisSidebar'),shade=document.getElementById('nexfisMenuBackdrop');
if(!btn||!panel||!shade)return;
let pinned=false;
const canHover=()=>window.matchMedia('(hover:hover) and (pointer:fine)').matches;
const mobile=()=>matchMedia('(max-width: 760px)').matches;
function setOpen(open){
 document.body.classList.toggle('nexfis-menu-open',open);
 btn.setAttribute('aria-expanded',String(open));
 btn.setAttribute('aria-label',open?'Fechar menu':'Abrir menu');
 shade.hidden=!open||(!mobile()&&canHover());
}
btn.addEventListener('click',()=>{if(pinned){pinned=false;setOpen(false)}else{pinned=true;setOpen(true)}});
btn.addEventListener('mouseenter',()=>{if(canHover()&&!mobile())setOpen(true)});
panel.addEventListener('mouseenter',()=>{if(canHover()&&!mobile())setOpen(true)});
function leave(e){if(!pinned&&canHover()&&!mobile()&&!panel.contains(e.relatedTarget)&&!btn.contains(e.relatedTarget))setOpen(false)}
btn.addEventListener('mouseleave',leave);panel.addEventListener('mouseleave',leave);
shade.addEventListener('click',()=>{pinned=false;setOpen(false)});
panel.querySelectorAll('[data-page]').forEach(el=>el.addEventListener('click',()=>{pinned=false;setOpen(false)}));
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&document.body.classList.contains('nexfis-menu-open')){pinned=false;setOpen(false);btn.focus()}});
window.addEventListener('resize',()=>{shade.hidden=(!mobile()&&canHover())||!document.body.classList.contains('nexfis-menu-open')});
})();