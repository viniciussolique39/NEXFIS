'use strict';
const { Service } = require('node-windows');
const path = require('path');
const svc = new Service({ name: 'NEXFIS', script: path.resolve(__dirname, '..', 'server.js') });
svc.on('uninstall', () => {
    console.log('Serviço removido');
    process.exit(0);
});
svc.on('alreadyuninstalled', () => process.exit(0));
svc.on('error', e => {
    console.error(e);
    process.exit(1);
});
svc.uninstall();
setTimeout(() => {
    console.error('Tempo esgotado');
    process.exit(1);
}, 45000).unref();
