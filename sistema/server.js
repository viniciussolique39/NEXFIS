// Dependências do servidor agrupadas por responsabilidade.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const express = require('express');
const multer = require('multer');
const AdmZip = require('adm-zip');
const { extractArchiveXml } = require('./lib/archive-extractor');
const { cumulativeStats } = require('./lib/cumulative-stats');
const app = express(), PORT = Number(process.env.PORT || 4100);
const VERSION = require('./package.json').version;
const BUILD = '1.0.26';
// O Multer recebe nomes multipart em Latin-1; navegadores enviam UTF-8.
function decodeUploadFilename(name) {
    if (typeof name !== 'string' || !/[ÃÂâ]/.test(name)) return name;
    try {
        const fixed = Buffer.from(name, 'latin1').toString('utf8');
        return fixed.includes('\uFFFD') ? name : fixed;
    } catch { return name; }
}

function criticalLog(type, error) { console.error(`[${new Date().toISOString()}] [${type}]`, error?.stack || error); }
process.on('unhandledRejection', e => criticalLog('UNHANDLED_REJECTION', e));
process.on('uncaughtException', e => { criticalLog('UNCAUGHT_EXCEPTION', e); process.exitCode = 1; serverInstance?.close(() => process.exit(1)); setTimeout(() => process.exit(1), 3000).unref(); });
let serverInstance;
const DATA = process.env.XML_VALIDATOR_DATA_DIR || (process.platform === 'win32' && process.env.PROGRAMDATA ? path.join(process.env.PROGRAMDATA, 'XML Validator', 'data') : path.join(__dirname, 'data'));
fs.mkdirSync(DATA, { recursive: true });
const store = require('./lib/sqlite-store').openStore(DATA);
const historyFile = path.join(DATA, 'historico.json');
const FIXED_USERNAME = 'XML.AUDI';
function admin(req, res, next) { if (req.auth.role !== 'admin')
    return res.status(403).json({ error: 'Acesso restrito ao administrador' }); next(); }
function canValidate(req, res, next) { if (!['admin', 'operador'].includes(req.auth.role))
    return res.status(403).json({ error: 'Perfil sem permissão para validar' }); next(); }
function cleanUsername(s) { return String(s || '').trim().toUpperCase(); }
function cnpjValid(s) { const n = String(s || '').replace(/\D/g, ''); if (!/^\d{14}$/.test(n) || /^(\d)\1{13}$/.test(n))
    return false; let calc = (len) => { let sum = 0, weight = len === 12 ? 5 : 6; for (let i = 0; i < len; i++) {
    sum += Number(n[i]) * weight;
    weight = weight === 2 ? 9 : weight - 1;
} const r = sum % 11; return r < 2 ? 0 : 11 - r; }; return calc(12) === Number(n[12]) && calc(13) === Number(n[13]); }
const sessions = new Map();
function readUsers() { return store.readUsers(); }
function saveUsers(u) { store.saveUsers(u); }
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) { return salt + ':' + crypto.scryptSync(password, salt, 64).toString('hex'); }
function checkPassword(p, stored) { try {
    const [salt, h] = stored.split(':');
    return crypto.timingSafeEqual(Buffer.from(h, 'hex'), crypto.scryptSync(p, salt, 64));
}
catch {
    return false;
} }
function audit(action, req, detail = {}) { const record = { id: crypto.randomUUID(), time: new Date().toISOString(), user: req?.auth?.username || 'anonymous', ip: req?.ip || null, action, detail, previousHash: store.auditLast() }; record.hash = crypto.createHash('sha256').update(JSON.stringify(record)).digest('hex'); store.auditAppend(record); }
// Acesso remoto desabilitado por padrão. Para a LAN, defina uma senha forte no ambiente.
const LAN_PASSWORD = process.env.NEXFIS_LAN_PASSWORD || '';
const LAN_ENABLED = LAN_PASSWORD.length >= 16;
function isLoopback(req) { return ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(String(req.socket.remoteAddress || '')); }
app.use((req,res,next) => {
  if (isLoopback(req)) return next();
  if (!LAN_ENABLED) return res.status(403).send('Acesso pela rede desativado. Configure NEXFIS_LAN_PASSWORD com no mínimo 16 caracteres.');
  const authorization = String(req.headers.authorization || '');
  let supplied = '';
  try { if (authorization.startsWith('Basic ')) { const decoded=Buffer.from(authorization.slice(6),'base64').toString('utf8'); supplied=decoded.slice(decoded.indexOf(':')+1); } } catch {}
  const expected=crypto.createHash('sha256').update(LAN_PASSWORD).digest();
  const actual=crypto.createHash('sha256').update(supplied).digest();
  if (!crypto.timingSafeEqual(actual,expected) || !authorization.startsWith('Basic ')) {
    res.setHeader('WWW-Authenticate','Basic realm="NEXFIS - Rede local", charset="UTF-8"');
    return res.status(401).send('Autenticação necessária para acesso pela rede local.');
  }
  req.lanAuthorized=true;
  next();
});
app.use(express.json({ limit: '64kb' }));
app.use('/api', (req, res, next) => { req.setTimeout(65000); res.setTimeout(65000); next(); });
app.use((req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cache-Control', 'no-store'); if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) {
    const origin = req.headers.origin;
    if (origin) {
        try {
            if (new URL(origin).host !== req.headers.host)
                return res.status(403).json({ error: 'Origem não autorizada' });
        }
        catch {
            return res.status(403).json({ error: 'Origem inválida' });
        }
    }
} next(); });
function cookies(req) { const out = {}; for (const part of (req.headers.cookie || '').split(';')) { const index = part.indexOf('='); if (index < 0) continue; try { out[decodeURIComponent(part.slice(0,index).trim())] = decodeURIComponent(part.slice(index+1).trim()); } catch { /* Ignore malformed cookie, do not return 500. */ } } return out; }
// Autorização administrativa para o acesso local e para dispositivos autenticados da LAN.
function auth(req, res, next) {
  if (!isLoopback(req) && !req.lanAuthorized) return res.status(401).json({error:'Acesso não autorizado.'});
  req.auth = { username: isLoopback(req) ? 'LOCAL' : 'REDE_LOCAL', role: 'admin' };
  next();
}
// Identidade de exibição por instalação (não substitui autenticação).
const normalizeProfileName = value => String(value ?? '').trim().replace(/\s+/g, ' ');
const validProfileName = name => name.length <= 100 && name.split(' ').filter(Boolean).length >= 2 && !/[<>\x00-\x1f]/.test(name);
app.get('/api/installation/profile', (req, res) => res.json({ profile: store.getProfile() }));
app.post('/api/installation/profile', (req, res) => {
  const name = normalizeProfileName(req.body?.name);
  if (!validProfileName(name)) return res.status(400).json({ error: 'Informe nome e sobrenome (até 100 caracteres).' });
  try { res.json({ profile: store.setProfile(name) }); }
  catch (error) { criticalLog('PROFILE_SAVE', error); res.status(500).json({ error: 'Não foi possível salvar o cadastro no banco de dados.' }); }
});
app.get('/api/auth/status', (req, res) => res.json({ setup: readUsers().length === 0, authenticated: !!sessions.get(cookies(req).xvsid), username: sessions.get(cookies(req).xvsid)?.username || null, role: sessions.get(cookies(req).xvsid)?.role || null }));
app.post('/api/auth/setup', (req, res) => { if (readUsers().length)
    return res.status(409).json({ error: 'Administrador já configurado' }); const { password } = req.body || {}; if (typeof password !== 'string' || password.length !== 7)
    return res.status(400).json({ error: 'A senha deve ter exatamente 7 caracteres' }); saveUsers([{ username: FIXED_USERNAME, passwordHash: hashPassword(password), role: 'admin' }]); audit('ADMIN_CREATED', req, { username: FIXED_USERNAME }); res.json({ ok: true }); });
// Recuperação offline: somente quem tem acesso ao computador servidor pode emitir um código.
const recoveryAttempts = new Map();
app.post('/api/auth/recover', (req, res) => {
    const key = req.ip || 'unknown';
    const current = recoveryAttempts.get(key) || { count: 0, until: 0 };
    if (current.until > Date.now()) return res.status(429).json({ error: 'Aguarde antes de tentar novamente.' });
    const username = cleanUsername(req.body?.username);
    const code = String(req.body?.code || '').trim();
    const password = req.body?.password;
    if (typeof password !== 'string' || password.length !== 7 || !/^[A-F0-9]{8}-[A-F0-9]{8}$/.test(code))
        return res.status(400).json({ error: 'Informe um código válido e uma senha de exatamente 7 caracteres.' });
    const record = store.getRecovery();
    const digest = crypto.createHash('sha256').update(code).digest('hex');
    const valid = record && record.username === username && record.expires > Date.now() &&
        typeof record.hash === 'string' && /^[a-f0-9]{64}$/.test(record.hash) &&
        crypto.timingSafeEqual(Buffer.from(record.hash, 'hex'), Buffer.from(digest, 'hex'));
    const users = readUsers();
    const user = users.find(u => cleanUsername(u.username) === username);
    if (!valid || !user) {
        current.count += 1;
        if (current.count >= 5) { current.until = Date.now() + 15 * 60 * 1000; current.count = 0; }
        recoveryAttempts.set(key, current);
        audit('PASSWORD_RECOVERY_FAILED', req, { username: username.slice(0, 40) });
        return res.status(400).json({ error: 'Código inválido ou expirado.' });
    }
    // Invalida o código antes de persistir a nova senha.
    store.clearRecovery();
    user.passwordHash = hashPassword(password);
    saveUsers(users);
    sessions.clear();
    attempts.clear();
    recoveryAttempts.clear();
    audit('PASSWORD_RECOVERED', req, { username });
    res.setHeader('Set-Cookie', 'xvsid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    res.json({ ok: true });
});
const attempts = new Map();
app.post('/api/auth/login', (req, res) => { const ip = cleanUsername(req.body?.username) || 'UNKNOWN', entry = attempts.get(ip) || { count: 0, until: 0 }; if (entry.until > Date.now())
    return res.status(429).json({ error: 'Muitas tentativas. Aguarde 15 minutos.' }); const user = readUsers().find(u => cleanUsername(u.username) === cleanUsername(req.body?.username)); if (!user || !checkPassword(req.body?.password || '', user.passwordHash)) {
    entry.count++;
    if (entry.count >= 5) {
        entry.until = Date.now() + 15 * 60 * 1000;
        entry.count = 0;
    }
    attempts.set(ip, entry);
    audit('LOGIN_FAILED', req, { username: String(req.body?.username || '').slice(0, 40) });
    return res.status(401).json({ error: 'Credenciais inválidas' });
} attempts.delete(ip); const token = crypto.randomBytes(32).toString('hex'); sessions.set(token, { username: user.username, role: user.role, expires: Date.now() + 8 * 3600 * 1000 }); res.setHeader('Set-Cookie', `xvsid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`); req.auth = { username: user.username }; audit('LOGIN_SUCCESS', req); res.json({ ok: true, username: user.username, role: user.role }); });
app.post('/api/auth/logout', auth, (req, res) => { sessions.delete(cookies(req).xvsid); audit('LOGOUT', req); res.setHeader('Set-Cookie', 'xvsid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'); res.json({ ok: true }); });
app.get('/api/audit', auth, admin, (req, res) => { const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100)); let lines = []; try {
    lines = store.auditList(limit);
}
catch { } audit('AUDIT_VIEW', req, { limit }); res.json(lines); });
app.get('/api/audit/verify', auth, admin, (req, res) => { let prev = 'GENESIS', count = 0; try {
    for (const item of store.auditAll()) {
        const o = { ...item }, h = o.hash;
        delete o.hash;
        if (o.previousHash !== prev || crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex') !== h)
            return res.json({ valid: false, checked: count });
        prev = h;
        count++;
    }
    res.json({ valid: true, checked: count });
}
catch (e) {
    res.status(500).json({ error: e.message });
} });
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 35 * 1024 * 1024, files: 100 } });
app.use(express.static(path.join(__dirname, 'public')));
app.get('/api/stats/cumulative', auth, (req, res) => {
    try { res.set('Cache-Control', 'no-store'); res.json(cumulativeStats(store)); }
    catch (error) { criticalLog('CUMULATIVE_STATS', error); res.status(500).json({ error: 'Não foi possível calcular os indicadores históricos.' }); }
});
app.get('/api/history', auth, (req, res) => { try {
    res.json(store.history());
}
catch {
    res.json([]);
} });
app.get('/api/history/:id', auth, (req, res) => { const id = String(req.params.id || ''); if (!/^[a-f0-9-]{36}$/i.test(id))
    return res.status(400).json({ error: 'Identificador inválido' }); try {
    const record = store.getValidation(id); if (!record) throw Error('Não encontrada');
    audit('VALIDATION_HISTORY_VIEW', req, { id });
    res.json(record);
}
catch (e) {
    res.status(404).json({ error: 'Detalhes indisponíveis para esta validação. Registros antigos podem conter apenas o resumo.' });
} });
const { parseXml, reportRows, csvRows, extractPdfText, digits, num, parser, find, text } = require('./lib/fiscal-parsers');
// Idempotência persistente por usuário + conteúdo e opções da conferência.
// O mesmo lote não cria outro histórico; concorrência simultânea retorna 409.
const activeValidations = new Set();
function requireResponsible(req, res, next) {
    const name = normalizeProfileName(store.getProfile()?.nome_completo);
    if (!validProfileName(name)) return res.status(409).json({ error: "Cadastre o nome completo do responsável antes de validar.", code: "PROFILE_REQUIRED" });
    req.validationResponsible = name;
    next();
}
function validationFingerprint(req) {
    const h = crypto.createHash('sha256');
    h.update('XML_VALIDATOR_6.00.04\0');
    h.update(req.auth.username + '\0' + req.validationResponsible + '\0');
    for (const field of ['valueColumn'])
        h.update(field + '=' + String(req.body?.[field] || '') + '\0');
    for (const field of ['xmls', 'report']) {
        const files = (req.files?.[field] || []).map(f => ({ name: f.originalname, hash: crypto.createHash('sha256').update(f.buffer).digest('hex') }));
        files.sort((a, b) => a.hash.localeCompare(b.hash) || a.name.localeCompare(b.name));
        for (const f of files)
            h.update(field + '\0' + f.hash + '\0' + f.name + '\0');
    }
    return h.digest('hex');
}
function idempotencyGuard(req, res, next) {
    if (!(req.files?.xmls || []).length)
        return next();
    const key = validationFingerprint(req), old = store.getIdempotency(key);
    const sourceId = req.body?.reprocessFrom;
    const forced = req.body?.reprocess === '1';
    if (sourceId) {
        const previous = store.getValidation(sourceId);
        if (!previous || (previous.fingerprint !== key && old?.id !== sourceId))
            return res.status(409).json({error:'Selecione os mesmos arquivos do lote original, com o mesmo responsável.'});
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
        return res.status(409).json({ error: 'Este lote já está em processamento. Aguarde a conclusão e tente novamente.', code: 'VALIDATION_IN_PROGRESS' });
    activeValidations.add(key);
    res.once('finish', () => activeValidations.delete(key));
    res.once('close', () => activeValidations.delete(key));
    const originalJson = res.json.bind(res);
    res.json = function (payload) {
        if (res.statusCode >= 200 && res.statusCode < 300 && payload?.id && payload?.results) {
            try {
                store.setIdempotency(key, payload.id, new Date().toISOString());
            }
            catch (e) {
                criticalLog('IDEMPOTENCY_INDEX', e);
            }
        }
        return originalJson(payload);
    };
    next();
}
const { archive: archiveCompanyFiles, readBatch } = require('./lib/company-archive')(app,{auth,audit,store});
app.post('/api/validate', auth, canValidate, requireResponsible, upload.fields([{ name: 'xmls', maxCount: 100 }, { name: 'report', maxCount: 1 }]), idempotencyGuard, validateBatch);
app.post('/api/history/:id/reprocess', auth, canValidate, requireResponsible, async (req,res) => {
    const previous = store.getValidation(req.params.id);
    if (!previous) return res.status(404).json({error:'Validação não encontrada.'});
    const key = 'reprocess:' + previous.id;
    if (activeValidations.has(key)) return res.status(409).json({error:'Este lote já está em processamento.'});
    activeValidations.add(key);
    try {
        req.files = readBatch(previous);
        if (!req.files) return res.status(409).json({error:'Os arquivos completos deste lote não estão arquivados. Selecione os originais para reprocessar.'});
        req.previousValidation = previous;
        await validateBatch(req,res);
    } finally { activeValidations.delete(key); }
});
async function validateBatch(req, res) {
    try {
        const uploads = req.files?.xmls || [], report = req.files?.report?.[0];
        const fingerprint = validationFingerprint(req);
        const batchEntries = new Map();
        const archiveInput = file => {
            const digest = crypto.createHash('sha256').update(file.buffer).digest('hex');
            batchEntries.set(digest,file.buffer);
            return { digest, originalname:file.originalname };
        };
        const batch = {xmls:uploads.map(archiveInput),report:report ? [archiveInput(report)] : []};
        for (const f of uploads) f.originalname = decodeUploadFilename(f.originalname);
        if (report) report.originalname = decodeUploadFilename(report.originalname);
        audit('VALIDATION_STARTED', req, { files: uploads.map(f => ({ name: f.originalname, size: f.size, sha256: crypto.createHash('sha256').update(f.buffer).digest('hex') })), report: report ? { name: report.originalname, size: report.size, sha256: crypto.createHash('sha256').update(report.buffer).digest('hex') } : null });
        if (!uploads.length)
            return res.status(400).json({ error: 'Selecione XMLs ou arquivos ZIP, RAR ou 7z.' });
        const xmlArchives = new Map();
        const docs = [], errors = [], seen = new Set(), seenKeys = new Map(), seenNumbers = new Map(), numberGroups = new Map(), duplicates = [], cancellationEvents = new Map(), fiscalEvents = [];
        function ingest(buffer, name) {
            if (!/\.xml$/i.test(name))
                return;
            try {
                const raw = buffer.toString('utf8');
                if (/<(?:[\w.-]+:)?(?:procInutNFe|inutNFe|retInutNFe)(?=[\s/>])/.test(raw)) {
                    const syntax = require('fast-xml-parser').XMLValidator.validate(raw);
                    if (syntax !== true) throw new Error('XML de inutilização malformado: ' + syntax.err.msg);
                    const tree = parser.parse(raw);
                    const envelope = tree.procInutNFe || tree;
                    if (Object.hasOwn(tree, 'procInutNFe') || Object.hasOwn(tree, 'inutNFe') || Object.hasOwn(tree, 'retInutNFe')) {
                        const request = envelope.inutNFe?.infInut;
                        const response = envelope.retInutNFe?.infInut;
                        if (!request && !response) throw new Error('XML de inutilização sem infInut');
                        const cStat = text(response?.cStat);
                        fiscalEvents.push({ arquivo: name, origem: 'XML', tipo: 'inutilizacao',
                            significado: 'Inutilização de numeração', cStat, motivo: text(response?.xMotivo),
                            inicio: text(response?.nNFIni || request?.nNFIni),
                            fim: text(response?.nNFFin || request?.nNFFin), confirmado: cStat === '102' });
                        return;
                    }
                }
                if (/<(?:[\w.-]+:)?(?:procEventoNFe|evento)(?=[\s>])/.test(raw)) {
                    const syntax = require('fast-xml-parser').XMLValidator.validate(raw);
                    if (syntax !== true) throw new Error('XML de evento malformado: ' + syntax.err.msg);
                    const event = parser.parse(raw); const infEv = find(find(event,'evento'), 'infEvento');
                    const response = find(event,'retEvento');
                    const returned = find(response,'infEvento');
                    const code = text(returned?.cStat);
                    const type = String(text(infEv?.tpEvento || ''));
                    const key = String(text(infEv?.chNFe || ''));
                    const eventNames = {'110111':'Cancelamento','110112':'Cancelamento por substituição'};
                    const accepted = Boolean(eventNames[type] && returned && ['101','135','155'].includes(code)
                        && /^\d{44}$/.test(key) && (type !== '110112' || key.slice(20,22) === '65') && text(returned.chNFe) === key && text(returned.tpEvento) === type);
                    const occurrence = {arquivo:name, origem:'XML', chave:key, codigo:type, cStat:code,
                        significado:eventNames[type] || 'Outro evento fiscal', motivo:text(returned?.xMotivo), confirmado:accepted};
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
                const numberKey = digits(d.emitenteCnpj || d.cnpjEmitente || d.cnpj || '') + '/' + digits(d.modelo) + '/' + digits(d.numero) + '/' + digits(d.serie);
                if (seenNumbers.has(numberKey) && seenNumbers.get(numberKey) !== d.chave) {
                    duplicates.push({ arquivo: name, chave: d.chave, tipo: 'Mesmo número/série com chaves diferentes' });
                    d.numeroDuplicado = true;
                    for (const previous of (numberGroups.get(numberKey) || [])) previous.numeroDuplicado = true;
                }
                seenNumbers.set(numberKey, d.chave);
                d.arquivado = true;
                xmlArchives.set(d.hash,buffer);
                docs.push(d);
                if (!numberGroups.has(numberKey)) numberGroups.set(numberKey, []);
                numberGroups.get(numberKey).push(d);
                seen.add(d.hash);
                if (d.chave)
                    seenKeys.set(d.chave, name);
            }
            catch (e) {
                errors.push({ arquivo: name, origem: 'Processamento do arquivo', erro: e.message });
            }
        }
        for (const f of uploads) {
            if (/\.(zip|rar|7z)$/i.test(f.originalname) || require('./lib/archive-extractor').detectArchiveType(f.buffer)) {
                try {
                    const entries = extractArchiveXml(f.buffer, f.originalname);
                    for (const entry of entries) ingest(entry.buffer, entry.name);
                }
                catch (e) {
                    errors.push({ arquivo: f.originalname, erro: 'Arquivo compactado: ' + e.message });
                }
            }
            else if (/\.xml$/i.test(f.originalname))
                ingest(f.buffer, f.originalname);
            else errors.push({ arquivo: f.originalname, erro: 'Formato não reconhecido. Envie XML, ZIP ou RAR.' });
        }
        for (const d of docs) if (cancellationEvents.has(d.chave)) { d.situacao = 'CANCELADA'; d.eventoFiscal = cancellationEvents.get(d.chave); }
        if (!docs.length) return res.status(422).json({ error: 'Nenhum XML fiscal válido neste lote. Nenhuma validação foi salva no histórico.', errors, fiscalEvents });
        const column = -1; // última coluna monetária; mapeamento manual removido na 6.00.03c
        let rows = [], reportWarning = '', reportProcessed = false, reportText = '';
        if (report) {
            if (/\.csv$/i.test(report.originalname)) {
                let csvText; try { csvText = new TextDecoder('utf-8', { fatal: true }).decode(report.buffer); } catch { csvText = report.buffer.toString('latin1'); } reportText = csvText; rows = csvRows(csvText, column);
                reportProcessed = rows.length > 0;
                if (!reportProcessed)
                    reportWarning = 'CSV sem registros reconhecidos. Comparação não realizada.';
            }
            else if (/\.pdf$/i.test(report.originalname)) {
                const parsed = await extractPdfText(report.buffer);
                if (parsed.text) {
                    reportText = parsed.text; rows = reportRows(parsed.text, column);
                    reportProcessed = rows.length > 0;
                }
                if (!parsed.text)
                    reportWarning = 'Não foi possível extrair texto do PDF. O relatório NÃO foi comparado. ' + parsed.diagnostic;
                else if (!rows.length)
                    reportWarning = 'Nenhuma linha de número/série e valor foi identificada no PDF. O relatório NÃO foi comparado. Confira o layout ou se é digitalizado.';
            }
            else
                return res.status(400).json({ error: 'Relatório deve ser PDF ou CSV.' });
        }
        const byKey = new Map();
        for (const r of rows) { const k = digits(r.numero) + '/' + digits(r.serie); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(r); }
        const documentKeys = new Set(docs.map(d => digits(d.numero) + '/' + digits(d.serie)));
        const documentKeyCounts = new Map();
        for (const d of docs) { const k = digits(d.numero) + '/' + digits(d.serie); documentKeyCounts.set(k, (documentKeyCounts.get(k) || 0) + 1); }
        const linhasSemXml = reportProcessed ? rows.filter(r => !documentKeys.has(digits(r.numero) + '/' + digits(r.serie))) : [];
        const byNum = new Map();
        for (const r of rows) {
            const k = digits(r.numero);
            if (!byNum.has(k)) byNum.set(k, []); byNum.get(k).push(r);
        }
        const results = docs.map(d => {
            const candidates = byKey.get(digits(d.numero) + '/' + digits(d.serie)) || [];
            const compositeKey = digits(d.numero) + '/' + digits(d.serie);
            const ambiguousDocuments = (documentKeyCounts.get(compositeKey) || 0) > 1;
            const exact = candidates.length === 1 && !ambiguousDocuments ? candidates[0] : null;
            const match = exact;
            const metodo = exact ? 'Número + série' : '—';
            const notes = [];
            if (candidates.length > 1) notes.push('Múltiplas linhas com mesmo número/série no relatório; pareamento ambíguo');
            if (ambiguousDocuments && reportProcessed) notes.push('Múltiplos XMLs com mesmo número/série: não é seguro vincular a uma única linha do relatório');
            if (Math.abs(d.somaItens - d.produtos) > 0.01)
                notes.push('Soma dos itens diferente do vProd no XML');
            if (reportProcessed && !match && candidates.length === 0)
                notes.push('Documento não localizado no relatório');
            if (match && match.valor != null && Math.abs(Math.round(d.valor * 100) - Math.round(match.valor * 100)) > 1)
                notes.push('Valor total divergente');
            if (match && match.valor == null)
                notes.push('Valor não extraído do relatório');
            if (d.numeroDuplicado) notes.push('Número/série duplicado com chaves diferentes');
            const status = d.situacao === 'CANCELADA' ? 'CANCELADA' : (d.numeroDuplicado || candidates.length > 1 || (ambiguousDocuments && reportProcessed)) ? 'CONFERIR' : reportProcessed ? (!match ? 'FALTANTE' : notes.some(n => n.includes('divergente') || n.includes('diferente')) ? 'DIVERGENTE' : notes.length ? 'CONFERIR' : 'OK') : notes.length ? 'CONFERIR' : 'VALIDADO';
            return { ...d, valorRelatorio: match?.valor ?? null, metodo, status, validacaoXml: { processado: true, situacaoFiscal: d.situacao, avisos: notes.filter(n => n.includes('XML')) }, conciliacao: { realizada: reportProcessed, resultado: !reportProcessed ? 'NAO_REALIZADA' : status === 'CANCELADA' ? 'CANCELADA' : status === 'OK' ? 'CONFORME' : status, pareamentoAmbiguo: candidates.length > 1 || ambiguousDocuments }, observacoes: notes, linhasCandidatas: candidates.length > 1 || ambiguousDocuments ? candidates : undefined, linhaRelatorio: match?.linha ?? null, camposRelatorio: match ? {frete:match.frete, desconto:match.desconto, trecho:match.original} : null };
        });
        const summary = { conciliacaoRealizada: reportProcessed, xmlsProcessados: docs.length, conformesConciliados: reportProcessed ? results.filter(x => x.status === 'OK').length : 0, xmlsValidadosSemConciliacao: !reportProcessed ? results.filter(x => x.status === 'VALIDADO').length : 0, valorTotalRelatorio: rows.reduce((a, r) => a + Math.round(r.valor * 100), 0) / 100, total: docs.length, ok: results.filter(x => ['OK', 'VALIDADO'].includes(x.status)).length, faltantes: results.filter(x => x.status === 'FALTANTE').length, divergentes: results.filter(x => x.status === 'DIVERGENTE').length, conferir: results.filter(x => x.status === 'CONFERIR').length, canceladas: results.filter(x => x.status === 'CANCELADA').length, linhasSemXml: linhasSemXml.length, erros: errors.length, duplicados: duplicates.length, linhasRelatorio: rows.length };
        const id = crypto.randomUUID(), record = { id, data: new Date().toISOString(), usuario: req.validationResponsible, resumo: summary, relatorio: report ? decodeUploadFilename(report.originalname) : null };
        const previous = req.previousValidation;
        const comparison = previous ? {id:previous.id, data:previous.data, resumo:previous.resumo} : null;
        if (comparison) {
            summary.validacaoAnterior = comparison.id;
            summary.loteOriginal = previous.resumo?.loteOriginal || comparison.id;
        }
        for (const [hash, buffer] of batchEntries) xmlArchives.set(hash,buffer);
        archiveCompanyFiles({ ...record, batch, fingerprint, comparison, results, errors, fiscalEvents, duplicates, linhasSemXml, reportWarning, reportProcessed }, xmlArchives, report, reportText);
        audit('VALIDATION_COMPLETED', req, { id, summary, reportProcessed, errors: errors.length });
        res.json({ id, comparison, summary, results, errors, fiscalEvents, duplicates, linhasSemXml, reportWarning, reportProcessed, reportEngine: report?.originalname?.toLowerCase().endsWith('.pdf') ? 'PDF com preservação de colunas' : 'CSV' });
    }
    catch (e) {
        audit('VALIDATION_FAILED', req, { error: e.message });
        res.status(500).json({ error: e.message });
    }
}
require('./lib/audit-report')(app, { auth, audit, DATA, store });
require('./lib/admin-routes')(app, { auth, admin, readUsers, cleanUsername, FIXED_USERNAME, hashPassword, saveUsers, sessions, audit, DATA, store });
require('./lib/extended-routes')(app, {auth,admin,audit,DATA,historyFile,store});
// Integração móvel removida: distribuição exclusiva do Portal Web.
app.get('/api/system/info', auth, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ hostname: os.hostname(), port: serverInstance?.address()?.port || PORT, version: VERSION, build: BUILD, uptimeSeconds: Math.floor(process.uptime()), database: 'NEXFIS.db' });
});
app.get('/api/health', (req, res) => { res.json({ ok: true, version: VERSION, build: BUILD, uptimeSeconds: Math.floor(process.uptime()) }); });
app.use('/api', (req, res) => res.status(404).json({ error: 'Rota de API não encontrada', code: 'NOT_FOUND' }));
app.use((err, req, res, next) => { criticalLog('HTTP_ERROR', err); if (res.headersSent)
    return next(err); res.status(err.status || 500).json({ error: err.status && err.status < 500 ? err.message : 'Falha interna do servidor', code: 'SERVER_ERROR' }); });
serverInstance = app.listen(PORT, process.env.HOST || (LAN_ENABLED ? '0.0.0.0' : '127.0.0.1'), () => console.log(`NEXFIS ${VERSION}: http://localhost:${serverInstance.address().port}`));
serverInstance.on('error', e => { if (e.code === 'EADDRINUSE')
    console.error(`A porta ${PORT} já está ocupada. Feche a outra instância ou acesse http://localhost:${serverInstance.address().port}`);
else
    criticalLog('SERVER_LISTEN', e); process.exitCode = 1; });
serverInstance.requestTimeout = 65000;
serverInstance.headersTimeout = 66000;
