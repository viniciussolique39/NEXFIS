// Registra o service worker apenas quando o navegador reconhece a origem como segura.
if ('serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(err => console.warn('PWA:', err)));
}
