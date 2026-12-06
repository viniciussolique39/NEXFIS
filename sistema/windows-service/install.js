// Instalador do serviço local NEXFIS Web na porta fixa 4100.
'use strict';
const { Service } = require('node-windows');
const path = require('path');
const svc = new Service({
    name: 'NEXFIS',
    description:
        'NEXFIS - Plataforma de Validacao Fiscal | Portal e processamento local de documentos fiscais (porta 4100)',
    script: path.resolve(__dirname, '..', 'server.js'),
    workingDirectory: path.resolve(__dirname, '..'),
    env: [
        { name: 'PORT', value: '4100' },
        {
            name: 'XML_VALIDATOR_DATA_DIR',
            value:
                process.env.XML_VALIDATOR_DATA_DIR ||
                path.join(process.env.PROGRAMDATA || path.resolve(__dirname, '..'), 'NEXFIS', 'data'),
        },
    ],
    wait: 2,
    grow: 0.5,
    maxRestarts: 10,
});
let finished = false;
const timer = setTimeout(() => {
    if (!finished) {
        console.error('Tempo excedido aguardando registro do servico.');
        process.exitCode = 1;
    }
}, 45000);
function done(ok) {
    finished = true;
    clearTimeout(timer);
    process.exitCode = ok ? 0 : 1;
}
svc.on('install', () => {
    console.log('Registro solicitado ao Windows; tentando iniciar o servico...');
    svc.start();
    done(true); // O BAT verifica o estado real via sc e HTTP.
});
svc.on('alreadyinstalled', () => {
    console.log('Servico ja registrado.');
    done(true);
});
svc.on('error', err => {
    console.error('Falha ao instalar:', err);
    done(false);
});
svc.install();
