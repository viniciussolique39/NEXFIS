// Remove o service worker e o cache da antiga PWA, caso existam neste navegador.
(() => {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker
        .getRegistrations()
        .then(registrations => {
            for (const registration of registrations) {
                const script =
                    registration.active?.scriptURL ||
                    registration.waiting?.scriptURL ||
                    registration.installing?.scriptURL ||
                    '';
                if (
                    new URL(registration.scope).origin === location.origin &&
                    /\/sw\.js(?:$|\?)/.test(script)
                ) {
                    registration.unregister().catch(() => {});
                }
            }
        })
        .catch(() => {});
    if ('caches' in window) {
        caches
            .keys()
            .then(keys =>
                Promise.all(
                    keys.filter(key => key.startsWith('nexfis-estaticos-')).map(key => caches.delete(key))
                )
            )
            .catch(() => {});
    }
})();
