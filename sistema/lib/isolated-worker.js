'use strict';
// Thread de processamento isolado (ver isolated.js).
const { parentPort, workerData } = require('worker_threads');
const { extractArchiveXml } = require('./archive-extractor');
const { extractPdfText } = require('./fiscal-parsers');

async function run() {
    const { task, name, data } = workerData;
    const buffer = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    if (task === 'archive') {
        const entries = extractArchiveXml(buffer, name).map(entry => ({
            name: entry.name,
            data: new Uint8Array(entry.buffer.buffer, entry.buffer.byteOffset, entry.buffer.byteLength),
        }));
        // Transfere sem copiar; buffers pequenos do Node podem compartilhar memória, então copia nesses casos.
        const result = entries.map(entry => ({ name: entry.name, data: Uint8Array.from(entry.data) }));
        parentPort.postMessage(
            { ok: true, result },
            result.map(entry => entry.data.buffer)
        );
        return;
    }
    if (task === 'pdf') {
        parentPort.postMessage({ ok: true, result: await extractPdfText(buffer) });
        return;
    }
    throw new Error('Tarefa desconhecida.');
}

run().catch(error => parentPort.postMessage({ ok: false, error: error.message }));
