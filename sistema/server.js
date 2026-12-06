// Dependências do servidor agrupadas por responsabilidade.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const express = require('express');
const multer = require('multer');
const { XMLValidator } = require('fast-xml-parser');
const { detectArchiveType } = require('./lib/archive-extractor');
const { extractArchiveIsolated, extractPdfIsolated } = require('./lib/isolated');
const { numberingGaps, integrityWarnings } = require('./lib/fiscal-checks');
const { cumulativeStats } = require('./lib/cumulative-stats');
// Endereço de escuta: somente a própria máquina por padrão. No Linux do WSL pode ser
// necessário 0.0.0.0 para o Windows alcançar o serviço (a rede do WSL não sai do PC).
const HOST = process.env.NEXFIS_HOST || '127.0.0.1';
const app = express().disable('x-powered-by'),
    PORT = Number(process.env.PORT || 4100);
const VERSION = require('./package.json').version;
const BUILD = '1.3.2';
// O Multer recebe nomes multipart em Latin-1; navegadores enviam UTF-8.
function decodeUploadFilename(name) {
    if (typeof name !== 'string' || !/[ÃÂâ]/.test(name)) return name;
    try {
        const fixed = Buffer.from(name, 'latin1').toString('utf8');
        return fixed.includes('\uFFFD') ? name : fixed;
    } catch {
        return name;
    }
}

function criticalLog(type, error) {
    console.error(`[${new Date().toISOString()}] [${type}]`, error?.stack || error);
}
let serverInstance;
process.on('unhandledRejection', e => criticalLog('UNHANDLED_REJECTION', e));
process.on('uncaughtException', e => {
    criticalLog('UNCAUGHT_EXCEPTION', e);
    process.exitCode = 1;
    serverInstance?.close(() => process.exit(1));
    setTimeout(() => process.exit(1), 3000).unref();
});
const DATA =
    process.env.XML_VALIDATOR_DATA_DIR ||
    (process.platform === 'win32' && process.env.PROGRAMDATA
        ? path.join(process.env.PROGRAMDATA, 'NEXFIS', 'data')
        : path.join(__dirname, 'data'));
fs.mkdirSync(DATA, { recursive: true });
const store = require('./lib/sqlite-store').openStore(DATA);
function audit(action, req, detail = {}) {
    const record = {
        id: crypto.randomUUID(),
        time: new Date().toISOString(),
        user: req?.auth?.nome || req?.auth?.username || 'LOCAL',
        ip: req?.ip || null,
        action,
        detail,
        previousHash: store.auditLast(),
    };
    record.hash = crypto.createHash('sha256').update(JSON.stringify(record)).digest('hex');
    store.auditAppend(record);
}
// Rede de casa (opcional, NEXFIS_REDE_LOCAL=1): aceita também o IPv4 privado do computador.
// Só endereços IP literais: nomes de domínio continuam recusados (proteção contra DNS rebinding).
const LAN_ENABLED = process.env.NEXFIS_REDE_LOCAL === '1';
function isPrivateIpHost(host) {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):\d{1,5}$/.exec(host || '');
    if (!m || m.slice(1).some(part => Number(part) > 255)) return false;
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
const isLocalHost = (host, port) => [`localhost:${port}`, `127.0.0.1:${port}`].includes(host);
// O serviço aceita HTTP no endereço local e, se ligada, na rede de casa.
app.use((req, res, next) => {
    const host = req.headers.host?.toLowerCase();
    if (!isLocalHost(host, req.socket.localPort) && !(LAN_ENABLED && isPrivateIpHost(host)))
        return res.status(403).json({ error: 'Endereço local não autorizado.' });
    const origin = req.headers.origin;
    if (
        (origin && origin !== 'http://' + req.headers.host.toLowerCase()) ||
        ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])
    )
        return res.status(403).json({ error: 'Origem não autorizada.' });
    res.set({
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
        'Cache-Control': 'no-store',
        'Content-Security-Policy':
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; frame-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
    });
    next();
});
app.use(express.json({ limit: '64kb' }));
// Validações abrem arquivos grandes em processo isolado (limite próprio de 5 min por arquivo);
// as demais rotas respondem em até 65 s.
const VALIDATION_ROUTE = /^\/api\/(validate|history\/[^/]+\/reprocess)$/;
app.use('/api', (req, res, next) => {
    const timeout = VALIDATION_ROUTE.test(req.originalUrl.split('?')[0]) ? 11 * 60 * 1000 : 65000;
    req.setTimeout(timeout);
    res.setTimeout(timeout);
    next();
});

// Login: contas, sessões e perfis (admin, operador, auditor).
const {
    auth,
    admin,
    canValidate,
    register: registerAuthRoutes,
    validFullName,
    normalizeName,
} = require('./lib/auth')({ store, audit });
registerAuthRoutes(app);
app.get('/api/audit', auth, admin, (req, res) => {
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
    let lines = [];
    try {
        lines = store.auditList(limit);
    } catch {}
    audit('AUDIT_VIEW', req, { limit });
    res.json(lines);
});
app.get('/api/audit/verify', auth, admin, (req, res) => {
    let prev = 'GENESIS',
        count = 0;
    try {
        for (const item of store.auditAll()) {
            const o = { ...item },
                h = o.hash;
            delete o.hash;
            if (
                o.previousHash !== prev ||
                crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex') !== h
            )
                return res.json({ valid: false, checked: count });
            prev = h;
            count++;
        }
        res.json({ valid: true, checked: count });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// Um ZIP de 150 MB comporta cerca de 40 mil NFC-e; o limite de 30 mil XMLs por compactado vale antes.
const MAX_UPLOAD_FILE_MB = 150;
const MAX_REQUEST_MB = 320;
// Lotes acima deste tamanho usam bastante memória (até ~1,7 GB para 30 mil notas): um por vez.
const HEAVY_BATCH_MB = 35;
let heavyBatchRunning = false;
function heavyBatchGate(bytes, req, res) {
    if (bytes <= HEAVY_BATCH_MB * 1024 * 1024) return true;
    if (heavyBatchRunning) {
        // Descarta o envio antes de responder: responder no meio do upload derruba a conexão
        // e o navegador mostraria só "falha de rede" em vez desta mensagem.
        const reply = () =>
            res.status(503).json({
                error: 'Outro lote grande está sendo processado agora. Aguarde ele terminar e envie de novo.',
            });
        if (req.readableEnded || req.complete) reply();
        else req.once('end', reply).resume();
        return false;
    }
    heavyBatchRunning = true;
    const release = () => {
        heavyBatchRunning = false;
    };
    res.once('close', release);
    return true;
}
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_UPLOAD_FILE_MB * 1024 * 1024, files: 100 },
});
const uploadFields = upload.fields([
    { name: 'xmls', maxCount: 100 },
    { name: 'report', maxCount: 1 },
]);
// Erros do Multer (arquivo grande, arquivos demais) viram mensagens claras em vez de "Falha interna".
const uploadErrorMessages = {
    LIMIT_FILE_SIZE: `Um dos arquivos excede ${MAX_UPLOAD_FILE_MB} MB. Divida o ZIP/RAR em partes menores.`,
    LIMIT_FILE_COUNT: 'Envie no máximo 100 arquivos por lote.',
    LIMIT_UNEXPECTED_FILE: 'Envie no máximo 100 XMLs/compactados e 1 relatório por lote.',
};
function receiveUpload(req, res, next) {
    uploadFields(req, res, error => {
        if (!error) return next();
        // O restante do envio não foi lido; fechar a conexão evita que a próxima requisição a reaproveite.
        res.set('Connection', 'close');
        if (error instanceof multer.MulterError)
            return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({
                error: uploadErrorMessages[error.code] || 'Envio inválido: ' + error.message,
                code: error.code,
            });
        next(error);
    });
}
app.use(express.static(path.join(__dirname, 'public')));
// AGPL-3.0, seção 13: quem usa o NEXFIS pela rede recebe o caminho para o código-fonte.
const SOURCE_URL = process.env.NEXFIS_SOURCE_URL || 'https://github.com/viniciussolique39/NEXFIS';
app.get('/codigo-fonte', (req, res) => res.redirect(302, SOURCE_URL));
// App do celular: versão disponível e download do APK (gerados por gerar-apk.ps1 em
// sistema/app-celular). O app é código aberto, então não exige login; só a rede de casa chega aqui.
const APP_DIR = process.env.NEXFIS_APP_DIR || path.join(__dirname, 'app-celular');
function appVersion() {
    try {
        const info = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'versao.json'), 'utf8'));
        const size = fs.statSync(path.join(APP_DIR, 'NEXFIS-celular.apk')).size;
        if (!Number.isSafeInteger(info.build) || !/^[0-9a-f]{64}$/.test(info.sha256)) return null;
        return { versao: String(info.versao || ''), build: info.build, sha256: info.sha256, tamanho: size };
    } catch {
        return null;
    }
}
app.get('/api/app/versao', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const info = appVersion();
    if (!info) return res.status(404).json({ error: 'Nenhuma versão do app publicada.' });
    res.json({ ...info, url: '/app/NEXFIS-celular.apk' });
});
app.get('/app/NEXFIS-celular.apk', (req, res) => {
    if (!appVersion()) return res.status(404).json({ error: 'Nenhuma versão do app publicada.' });
    res.set('Cache-Control', 'no-store');
    res.type('application/vnd.android.package-archive').sendFile(path.join(APP_DIR, 'NEXFIS-celular.apk'), {
        headers: { 'Content-Disposition': 'attachment; filename="NEXFIS-celular.apk"' },
    });
});
app.get('/LICENSE.txt', (req, res) =>
    res.type('text/plain; charset=utf-8').sendFile(path.join(__dirname, 'LICENSE'))
);
app.get('/api/stats/cumulative', auth, (req, res) => {
    try {
        res.set('Cache-Control', 'no-store');
        res.json(cumulativeStats(store));
    } catch (error) {
        criticalLog('CUMULATIVE_STATS', error);
        res.status(500).json({ error: 'Não foi possível calcular os indicadores históricos.' });
    }
});
app.get('/api/history', auth, (req, res) => {
    try {
        res.json(store.history());
    } catch {
        res.json([]);
    }
});
app.get('/api/history/:id', auth, (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[a-f0-9-]{36}$/i.test(id)) return res.status(400).json({ error: 'Identificador inválido' });
    try {
        const record = store.getValidation(id);
        if (!record) throw Error('Não encontrada');
        audit('VALIDATION_HISTORY_VIEW', req, { id });
        res.json(record);
    } catch (e) {
        res.status(404).json({
            error: 'Detalhes indisponíveis para esta validação. Registros antigos podem conter apenas o resumo.',
        });
    }
});
const { parseXml, reportRows, csvRows, digits, num, parser, find, text } = require('./lib/fiscal-parsers');
// Idempotência persistente por usuário + conteúdo e opções da conferência.
// O mesmo lote não cria outro histórico; concorrência simultânea retorna 409.
const activeValidations = new Set();
function requireResponsible(req, res, next) {
    // O responsável pela conferência é a pessoa logada.
    const name = normalizeName(req.auth.nome);
    if (!validFullName(name))
        return res.status(409).json({
            error: 'Cadastre seu nome completo na conta antes de validar.',
            code: 'PROFILE_REQUIRED',
        });
    req.validationResponsible = name;
    next();
}
function validationFingerprint(req) {
    const h = crypto.createHash('sha256');
    // Mantém compatibilidade com os lotes registrados antes desta atualização.
    h.update('XML_VALIDATOR_6.00.04\0');
    // 'LOCAL' era o usuário fixo das versões sem login; mantido para reconhecer lotes antigos.
    h.update('LOCAL' + '\0' + req.validationResponsible + '\0');
    for (const field of ['valueColumn']) h.update(field + '=' + String(req.body?.[field] || '') + '\0');
    for (const field of ['xmls', 'report']) {
        const files = (req.files?.[field] || []).map(f => ({
            name: f.originalname,
            hash: crypto.createHash('sha256').update(f.buffer).digest('hex'),
        }));
        files.sort((a, b) => a.hash.localeCompare(b.hash) || a.name.localeCompare(b.name));
        for (const f of files) h.update(field + '\0' + f.hash + '\0' + f.name + '\0');
    }
    return h.digest('hex');
}
function idempotencyGuard(req, res, next) {
    if (!(req.files?.xmls || []).length) return next();
    const key = validationFingerprint(req),
        old = store.getIdempotency(key);
    const sourceId = req.body?.reprocessFrom;
    const forced = req.body?.reprocess === '1';
    if (sourceId) {
        const previous = store.getValidation(sourceId);
        if (!previous || (previous.fingerprint !== key && old?.id !== sourceId))
            return res
                .status(409)
                .json({ error: 'Selecione os mesmos arquivos do lote original, com o mesmo responsável.' });
    }
    if (forced) req.previousValidation = store.getValidation(sourceId || old?.id || '');
    if (!forced && old?.id) {
        const saved = store.getValidation(old.id);
        if (saved?.resumo && Array.isArray(saved.results)) {
            audit('VALIDATION_REUSED', req, { id: old.id });
            return res.status(200).json({ ...saved, summary: saved.resumo, id: old.id, reused: true });
        }
    }
    if (activeValidations.has(key))
        return res.status(409).json({
            error: 'Este lote já está em processamento. Aguarde a conclusão e tente novamente.',
            code: 'VALIDATION_IN_PROGRESS',
        });
    activeValidations.add(key);
    res.once('finish', () => activeValidations.delete(key));
    res.once('close', () => activeValidations.delete(key));
    const originalJson = res.json.bind(res);
    res.json = function (payload) {
        if (res.statusCode >= 200 && res.statusCode < 300 && payload?.id && payload?.results) {
            try {
                store.setIdempotency(key, payload.id, new Date().toISOString());
            } catch (e) {
                criticalLog('IDEMPOTENCY_INDEX', e);
            }
        }
        return originalJson(payload);
    };
    next();
}
const { archive: archiveCompanyFiles, readBatch } = require('./lib/company-archive')(app, {
    auth,
    canValidate,
    audit,
    store,
});
app.post(
    '/api/validate',
    auth,
    canValidate,
    requireResponsible,
    (req, res, next) => {
        const length = Number(req.headers['content-length']);
        if (!Number.isSafeInteger(length) || length < 1)
            return res.status(411).json({ error: 'O tamanho do envio precisa ser informado.' });
        if (length > MAX_REQUEST_MB * 1024 * 1024)
            return res
                .status(413)
                .json({ error: `O envio excede ${MAX_REQUEST_MB} MB. Divida os arquivos em lotes menores.` });
        if (!heavyBatchGate(length, req, res)) return;
        next();
    },
    receiveUpload,
    idempotencyGuard,
    validateBatch
);
app.post('/api/history/:id/reprocess', auth, canValidate, requireResponsible, async (req, res) => {
    const previous = store.getValidation(req.params.id);
    if (!previous) return res.status(404).json({ error: 'Validação não encontrada.' });
    const key = 'reprocess:' + previous.id;
    if (activeValidations.has(key))
        return res.status(409).json({ error: 'Este lote já está em processamento.' });
    activeValidations.add(key);
    try {
        req.files = readBatch(previous);
        if (!req.files)
            return res.status(409).json({
                error: 'Os arquivos completos deste lote não estão arquivados. Selecione os originais para reprocessar.',
            });
        const bytes = [...req.files.xmls, ...req.files.report].reduce((n, f) => n + f.buffer.length, 0);
        if (!heavyBatchGate(bytes, req, res)) return;
        req.previousValidation = previous;
        await validateBatch(req, res);
    } finally {
        activeValidations.delete(key);
    }
});
// Número e série normalizados: chave usada para parear XML com a linha do relatório.
const numberSeriesKey = item => digits(item.numero) + '/' + digits(item.serie);

// Resultado da conferência de um documento, na ordem de prioridade das regras fiscais.
function documentStatus({ doc, match, notes, reportProcessed, ambiguous }) {
    if (doc.homologacao) return 'CONFERIR';
    if (doc.situacao === 'CANCELADA') return 'CANCELADA';
    if (doc.numeroDuplicado || ambiguous) return 'CONFERIR';
    if (!reportProcessed) return notes.length ? 'CONFERIR' : 'VALIDADO';
    if (!match) return 'FALTANTE';
    if (notes.some(n => n.includes('divergente') || n.includes('diferente'))) return 'DIVERGENTE';
    return notes.length ? 'CONFERIR' : 'OK';
}

async function validateBatch(req, res) {
    try {
        const uploads = req.files?.xmls || [],
            report = req.files?.report?.[0];
        const fingerprint = validationFingerprint(req);
        const batchEntries = new Map();
        const archiveInput = file => {
            const digest = crypto.createHash('sha256').update(file.buffer).digest('hex');
            batchEntries.set(digest, file.buffer);
            return { digest, originalname: file.originalname };
        };
        const batch = { xmls: uploads.map(archiveInput), report: report ? [archiveInput(report)] : [] };
        for (const f of uploads) f.originalname = decodeUploadFilename(f.originalname);
        if (report) report.originalname = decodeUploadFilename(report.originalname);
        audit('VALIDATION_STARTED', req, {
            files: uploads.map(f => ({
                name: f.originalname,
                size: f.size,
                sha256: crypto.createHash('sha256').update(f.buffer).digest('hex'),
            })),
            report: report
                ? {
                      name: report.originalname,
                      size: report.size,
                      sha256: crypto.createHash('sha256').update(report.buffer).digest('hex'),
                  }
                : null,
        });
        if (!uploads.length)
            return res.status(400).json({ error: 'Selecione XMLs ou arquivos ZIP, RAR ou 7z.' });
        const xmlArchives = new Map();
        const docs = [],
            errors = [],
            seen = new Set(),
            seenKeys = new Map(),
            seenNumbers = new Map(),
            numberGroups = new Map(),
            duplicates = [],
            cancellationEvents = new Map(),
            fiscalEvents = [];
        function ingest(buffer, name) {
            if (!/\.xml$/i.test(name)) return;
            try {
                const raw = buffer.toString('utf8');
                if (/<(?:[\w.-]+:)?(?:procInutNFe|inutNFe|retInutNFe)(?=[\s/>])/.test(raw)) {
                    const syntax = XMLValidator.validate(raw);
                    if (syntax !== true) throw new Error('XML de inutilização malformado: ' + syntax.err.msg);
                    const tree = parser.parse(raw);
                    const envelope = tree.procInutNFe || tree;
                    if (
                        Object.hasOwn(tree, 'procInutNFe') ||
                        Object.hasOwn(tree, 'inutNFe') ||
                        Object.hasOwn(tree, 'retInutNFe')
                    ) {
                        const request = envelope.inutNFe?.infInut;
                        const response = envelope.retInutNFe?.infInut;
                        if (!request && !response) throw new Error('XML de inutilização sem infInut');
                        const cStat = text(response?.cStat);
                        const field = name => text(response?.[name] || request?.[name]);
                        fiscalEvents.push({
                            arquivo: name,
                            origem: 'XML',
                            tipo: 'inutilizacao',
                            significado: 'Inutilização de numeração',
                            cStat,
                            motivo: text(response?.xMotivo),
                            cnpj: field('CNPJ'),
                            modelo: field('mod'),
                            serie: field('serie'),
                            ano: field('ano'),
                            ambiente: field('tpAmb'),
                            inicio: text(response?.nNFIni || request?.nNFIni),
                            fim: text(response?.nNFFin || request?.nNFFin),
                            confirmado: cStat === '102',
                        });
                        return;
                    }
                }
                if (/<(?:[\w.-]+:)?(?:procEventoNFe|evento)(?=[\s>])/.test(raw)) {
                    const syntax = XMLValidator.validate(raw);
                    if (syntax !== true) throw new Error('XML de evento malformado: ' + syntax.err.msg);
                    const event = parser.parse(raw);
                    const infEv = find(find(event, 'evento'), 'infEvento');
                    const response = find(event, 'retEvento');
                    const returned = find(response, 'infEvento');
                    const code = text(returned?.cStat);
                    const type = String(text(infEv?.tpEvento || ''));
                    const key = String(text(infEv?.chNFe || ''));
                    const eventNames = { 110111: 'Cancelamento', 110112: 'Cancelamento por substituição' };
                    const accepted = Boolean(
                        eventNames[type] &&
                        returned &&
                        ['101', '135', '155'].includes(code) &&
                        /^\d{44}$/.test(key) &&
                        (type !== '110112' || key.slice(20, 22) === '65') &&
                        text(returned.chNFe) === key &&
                        text(returned.tpEvento) === type
                    );
                    const occurrence = {
                        arquivo: name,
                        origem: 'XML',
                        chave: key,
                        codigo: type,
                        cStat: code,
                        significado: eventNames[type] || 'Outro evento fiscal',
                        motivo: text(returned?.xMotivo),
                        confirmado: accepted,
                    };
                    fiscalEvents.push(occurrence);
                    if (accepted) cancellationEvents.set(key, occurrence);
                    return;
                }
                const d = parseXml(buffer, name);
                if (seen.has(d.hash)) {
                    duplicates.push({ arquivo: name, chave: d.chave, tipo: 'Conteúdo idêntico' });
                    return;
                }
                if (d.chave && seenKeys.has(d.chave)) {
                    duplicates.push({ arquivo: name, chave: d.chave, tipo: 'Chave de acesso repetida' });
                    return;
                }
                const numberKey =
                    digits(d.emitenteCnpj || d.cnpjEmitente || d.cnpj || '') +
                    '/' +
                    digits(d.modelo) +
                    '/' +
                    digits(d.numero) +
                    '/' +
                    digits(d.serie);
                if (seenNumbers.has(numberKey) && seenNumbers.get(numberKey) !== d.chave) {
                    duplicates.push({
                        arquivo: name,
                        chave: d.chave,
                        tipo: 'Mesmo número/série com chaves diferentes',
                    });
                    d.numeroDuplicado = true;
                    for (const previous of numberGroups.get(numberKey) || []) previous.numeroDuplicado = true;
                }
                seenNumbers.set(numberKey, d.chave);
                d.arquivado = true;
                xmlArchives.set(d.hash, buffer);
                docs.push(d);
                if (!numberGroups.has(numberKey)) numberGroups.set(numberKey, []);
                numberGroups.get(numberKey).push(d);
                seen.add(d.hash);
                if (d.chave) seenKeys.set(d.chave, name);
            } catch (e) {
                errors.push({ arquivo: name, origem: 'Processamento do arquivo', erro: e.message });
            }
        }
        for (const f of uploads) {
            if (/\.(zip|rar|7z)$/i.test(f.originalname) || detectArchiveType(f.buffer)) {
                try {
                    const entries = await extractArchiveIsolated(f.buffer, f.originalname);
                    for (const entry of entries) ingest(entry.buffer, entry.name);
                } catch (e) {
                    errors.push({ arquivo: f.originalname, erro: 'Arquivo compactado: ' + e.message });
                }
            } else if (/\.xml$/i.test(f.originalname)) ingest(f.buffer, f.originalname);
            else
                errors.push({
                    arquivo: f.originalname,
                    erro: 'Formato não reconhecido. Envie XML, ZIP ou RAR.',
                });
        }
        for (const d of docs)
            if (!d.homologacao && cancellationEvents.has(d.chave)) {
                d.situacao = 'CANCELADA';
                d.eventoFiscal = cancellationEvents.get(d.chave);
            }
        if (!docs.length)
            return res.status(422).json({
                error: 'Nenhum XML fiscal válido neste lote. Nenhuma validação foi salva no histórico.',
                errors,
                fiscalEvents,
            });
        fiscalEvents.push(...numberingGaps(docs, fiscalEvents));
        const column = -1; // última coluna monetária; mapeamento manual removido na 6.00.03c
        let rows = [],
            reportWarning = '',
            reportProcessed = false,
            reportText = '';
        if (report) {
            if (/\.csv$/i.test(report.originalname)) {
                let csvText;
                try {
                    csvText = new TextDecoder('utf-8', { fatal: true }).decode(report.buffer);
                } catch {
                    csvText = report.buffer.toString('latin1');
                }
                reportText = csvText;
                rows = csvRows(csvText, column);
                reportProcessed = rows.length > 0;
                if (!reportProcessed)
                    reportWarning = 'CSV sem registros reconhecidos. Comparação não realizada.';
            } else if (/\.pdf$/i.test(report.originalname)) {
                let parsed;
                try {
                    parsed = await extractPdfIsolated(report.buffer);
                } catch (error) {
                    parsed = { text: null, diagnostic: error.message };
                }
                if (parsed.text) {
                    reportText = parsed.text;
                    rows = reportRows(parsed.text, column);
                    reportProcessed = rows.length > 0;
                }
                if (!parsed.text)
                    reportWarning =
                        'Não foi possível extrair texto do PDF. O relatório NÃO foi comparado. ' +
                        parsed.diagnostic;
                else if (!rows.length)
                    reportWarning =
                        'Nenhuma linha de número/série e valor foi identificada no PDF. O relatório NÃO foi comparado. Confira o layout ou se é digitalizado.';
            } else return res.status(400).json({ error: 'Relatório deve ser PDF ou CSV.' });
        }
        const byKey = new Map();
        for (const r of rows) {
            const k = numberSeriesKey(r);
            if (!byKey.has(k)) byKey.set(k, []);
            byKey.get(k).push(r);
        }
        const documentKeyCounts = new Map();
        for (const d of docs.filter(d => !d.homologacao)) {
            const k = numberSeriesKey(d);
            documentKeyCounts.set(k, (documentKeyCounts.get(k) || 0) + 1);
        }
        const linhasSemXml = reportProcessed
            ? rows.filter(r => !documentKeyCounts.has(numberSeriesKey(r)))
            : [];
        const results = docs.map(d => {
            const candidates = byKey.get(numberSeriesKey(d)) || [];
            const ambiguousDocuments = (documentKeyCounts.get(numberSeriesKey(d)) || 0) > 1;
            const exact = candidates.length === 1 && !ambiguousDocuments ? candidates[0] : null;
            const match = d.homologacao ? null : exact;
            const metodo = match ? 'Número + série' : '—';
            const notes = [];
            if (d.homologacao) notes.push('Documento de homologação, sem valor fiscal.');
            if (candidates.length > 1)
                notes.push('Múltiplas linhas com mesmo número/série no relatório; pareamento ambíguo');
            if (ambiguousDocuments && reportProcessed)
                notes.push(
                    'Múltiplos XMLs com mesmo número/série: não é seguro vincular a uma única linha do relatório'
                );
            if (Math.abs(d.somaItens - d.produtos) > 0.01)
                notes.push('Soma dos itens diferente do vProd no XML');
            if (reportProcessed && !match && candidates.length === 0)
                notes.push('Documento não localizado no relatório');
            if (
                match &&
                match.valor != null &&
                Math.abs(Math.round(d.valor * 100) - Math.round(match.valor * 100)) > 1
            )
                notes.push('Valor total divergente');
            if (match && match.valor == null) notes.push('Valor não extraído do relatório');
            if (d.numeroDuplicado) notes.push('Número/série duplicado com chaves diferentes');
            const status = documentStatus({
                doc: d,
                match,
                notes: [...notes, ...integrityWarnings(d.avisosFiscais)],
                reportProcessed,
                ambiguous: candidates.length > 1 || (ambiguousDocuments && reportProcessed),
            });
            return {
                ...d,
                valorRelatorio: match?.valor ?? null,
                metodo,
                status,
                validacaoXml: {
                    processado: true,
                    situacaoFiscal: d.situacao,
                    avisos: [...notes.filter(n => n.includes('XML')), ...d.avisosFiscais],
                },
                conciliacao: {
                    realizada: reportProcessed,
                    resultado: !reportProcessed
                        ? 'NAO_REALIZADA'
                        : status === 'CANCELADA'
                          ? 'CANCELADA'
                          : status === 'OK'
                            ? 'CONFORME'
                            : status,
                    pareamentoAmbiguo: candidates.length > 1 || ambiguousDocuments,
                },
                observacoes: [...notes, ...d.avisosFiscais],
                linhasCandidatas:
                    !d.homologacao && (candidates.length > 1 || ambiguousDocuments) ? candidates : undefined,
                linhaRelatorio: match?.linha ?? null,
                camposRelatorio: match
                    ? { frete: match.frete, desconto: match.desconto, trecho: match.original }
                    : null,
            };
        });
        const summary = {
            conciliacaoRealizada: reportProcessed,
            xmlsProcessados: docs.length,
            conformesConciliados: reportProcessed ? results.filter(x => x.status === 'OK').length : 0,
            xmlsValidadosSemConciliacao: !reportProcessed
                ? results.filter(x => x.status === 'VALIDADO').length
                : 0,
            valorTotalRelatorio: rows.reduce((a, r) => a + Math.round(r.valor * 100), 0) / 100,
            total: docs.length,
            ok: results.filter(x => ['OK', 'VALIDADO'].includes(x.status)).length,
            faltantes: results.filter(x => x.status === 'FALTANTE').length,
            divergentes: results.filter(x => x.status === 'DIVERGENTE').length,
            conferir: results.filter(x => x.status === 'CONFERIR').length,
            canceladas: results.filter(x => x.status === 'CANCELADA').length,
            linhasSemXml: linhasSemXml.length,
            erros: errors.length,
            duplicados: duplicates.length,
            linhasRelatorio: rows.length,
        };
        const id = crypto.randomUUID(),
            record = {
                id,
                data: new Date().toISOString(),
                usuario: req.validationResponsible,
                resumo: summary,
                relatorio: report ? decodeUploadFilename(report.originalname) : null,
            };
        const previous = req.previousValidation;
        const comparison = previous
            ? { id: previous.id, data: previous.data, resumo: previous.resumo }
            : null;
        if (comparison) {
            summary.validacaoAnterior = comparison.id;
            summary.loteOriginal = previous.resumo?.loteOriginal || comparison.id;
        }
        for (const [hash, buffer] of batchEntries) xmlArchives.set(hash, buffer);
        archiveCompanyFiles(
            {
                ...record,
                batch,
                fingerprint,
                comparison,
                results,
                errors,
                fiscalEvents,
                duplicates,
                linhasSemXml,
                reportWarning,
                reportProcessed,
            },
            xmlArchives,
            report,
            reportText
        );
        audit('VALIDATION_COMPLETED', req, { id, summary, reportProcessed, errors: errors.length });
        res.json({
            id,
            comparison,
            summary,
            results,
            errors,
            fiscalEvents,
            duplicates,
            linhasSemXml,
            reportWarning,
            reportProcessed,
            reportEngine: report?.originalname?.toLowerCase().endsWith('.pdf')
                ? 'PDF com preservação de colunas'
                : 'CSV',
        });
    } catch (e) {
        criticalLog('VALIDATION_FAILED', e);
        audit('VALIDATION_FAILED', req);
        res.status(500).json({
            error: 'Não foi possível concluir a validação. Consulte o log do serviço NEXFIS.',
        });
    }
}
require('./lib/audit-report')(app, { auth, audit, store });
require('./lib/admin-routes')(app, { auth, admin, audit, DATA, store });
require('./lib/extended-routes')(app, { auth, admin, canValidate, audit, store });
require('./lib/devices')(app, { auth, audit, store });
require('./lib/overview-details')(app, { auth, store, criticalLog });
app.get('/api/system/info', auth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
        hostname: os.hostname(),
        port: serverInstance?.address()?.port || PORT,
        version: VERSION,
        build: BUILD,
        app: appVersion()?.versao || null,
        uptimeSeconds: Math.floor(process.uptime()),
        database: 'NEXFIS.db',
    });
});
// Consulta de uma nota pela chave de acesso (QR Code do cupom, código de barras do DANFE ou digitada).
// Aceita a chave pura ou o conteúdo inteiro do QR Code e pega a primeira sequência de 44 dígitos.
app.get('/api/notas/:chave', auth, (req, res) => {
    const key = /\d{44}/.exec(String(req.params.chave || '').replace(/[\s.\-/]/g, ''))?.[0];
    if (!key) return res.status(400).json({ error: 'Chave de acesso inválida: são 44 números.' });
    const found = store.findByKey(key);
    const latest = found[0]?.doc;
    res.json({
        chave: key,
        nota: latest
            ? {
                  numero: latest.numero,
                  serie: latest.serie,
                  modelo: latest.modelo,
                  emitente: latest.emitente,
                  cnpj: latest.cnpj,
                  emissao: latest.emissao,
                  valor: latest.valor,
                  situacao: latest.situacao,
              }
            : null,
        validacoes: found.map(({ record, doc }) => ({
            id: record.id,
            data: record.data,
            relatorio: record.relatorio || null,
            conciliado: record.reportProcessed === true,
            status: doc.status,
            valorRelatorio: doc.valorRelatorio ?? null,
            observacoes: (doc.observacoes || []).slice(0, 5),
        })),
    });
});
app.get('/api/health', (req, res) => {
    res.json({ ok: true, version: VERSION, build: BUILD, uptimeSeconds: Math.floor(process.uptime()) });
});
app.use('/api', (req, res) =>
    res.status(404).json({ error: 'Rota de API não encontrada', code: 'NOT_FOUND' })
);
app.use((err, req, res, next) => {
    criticalLog('HTTP_ERROR', err);
    if (res.headersSent) return next(err);
    res.status(err.status || 500).json({
        error: err.status && err.status < 500 ? err.message : 'Falha interna do servidor',
        code: 'SERVER_ERROR',
    });
});
serverInstance = app.listen(PORT, HOST, () =>
    console.log(`NEXFIS ${VERSION}: http://localhost:${serverInstance.address().port}`)
);
serverInstance.on('error', e => {
    if (e.code === 'EADDRINUSE')
        console.error(
            `A porta ${PORT} já está ocupada. Feche a outra instância ou acesse http://localhost:${PORT}`
        );
    else criticalLog('SERVER_LISTEN', e);
    process.exitCode = 1;
});
serverInstance.requestTimeout = 65000;
serverInstance.headersTimeout = 66000;
