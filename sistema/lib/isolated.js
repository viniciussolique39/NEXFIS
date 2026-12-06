'use strict';
// Abre arquivos enviados (compactados e PDF) numa thread separada, com limite de memória
// e de tempo. Um arquivo malicioso ou pesado demais encerra só essa thread: o serviço
// continua respondendo e a validação recebe uma mensagem de erro clara.
const path = require('path');
const { Worker } = require('worker_threads');

const LIMITS = {
    archive: { timeoutMs: 5 * 60 * 1000, memoryMb: 768 },
    pdf: { timeoutMs: 60 * 1000, memoryMb: 512 },
};

function runIsolated(task, buffer, name, limits = LIMITS[task]) {
    return new Promise((resolve, reject) => {
        // Cópia própria do conteúdo: a original continua disponível para arquivar o lote.
        const copy = Uint8Array.from(buffer);
        const worker = new Worker(path.join(__dirname, 'isolated-worker.js'), {
            workerData: { task, name, data: copy },
            transferList: [copy.buffer],
            resourceLimits: { maxOldGenerationSizeMb: limits.memoryMb, maxYoungGenerationSizeMb: 64 },
        });
        let settled = false;
        const finish = (fn, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            worker.terminate().catch(() => {});
            fn(value);
        };
        const timer = setTimeout(
            () =>
                finish(
                    reject,
                    new Error(
                        `Tempo limite excedido ao abrir o arquivo (${Math.round(limits.timeoutMs / 1000)} s). Divida o lote.`
                    )
                ),
            limits.timeoutMs
        );
        worker.once('message', message =>
            message.ok ? finish(resolve, message.result) : finish(reject, new Error(message.error))
        );
        worker.once('error', error =>
            finish(
                reject,
                error.code === 'ERR_WORKER_OUT_OF_MEMORY'
                    ? new Error('Arquivo excede o limite de memória para processamento. Divida o lote.')
                    : error
            )
        );
        worker.once('exit', code =>
            finish(reject, new Error('Processamento do arquivo interrompido (código ' + code + ').'))
        );
    });
}

const toBuffer = view => Buffer.from(view.buffer, view.byteOffset, view.byteLength);

/** Extrai os XMLs de um ZIP/RAR/7z fora da thread principal. */
async function extractArchiveIsolated(buffer, name, limits) {
    const entries = await runIsolated('archive', buffer, name, limits);
    return entries.map(entry => ({ name: entry.name, buffer: toBuffer(entry.data) }));
}

/** Extrai o texto do relatório em PDF fora da thread principal. */
function extractPdfIsolated(buffer, limits) {
    return runIsolated('pdf', buffer, 'relatorio.pdf', limits);
}

module.exports = { extractArchiveIsolated, extractPdfIsolated, LIMITS };
