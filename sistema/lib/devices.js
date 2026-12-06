'use strict';
// Celulares conectados ao NEXFIS para receber notificações (app Android).
//
// - O app pede o token usando a sessão de login (cookie) do portal; o token aparece uma
//   única vez e só o hash SHA-256 fica no banco.
// - Com o token, o app consulta somente /api/app/novidades: avisos curtos, sem dados de
//   notas. Ele não dá acesso ao portal nem às validações.
// - A conta desativada, a senha trocada ou o "Desconectar" nas Configurações cortam o token.
const crypto = require('crypto');

const MAX_PER_USER = 5;
const TOUCH_MS = 10 * 60 * 1000;
const FOR_EVERYONE = ['VALIDATION_COMPLETED', 'VALIDATION_FAILED'];
const FOR_ADMIN = ['AUTH_LOGIN_FAILED', 'BACKUP_RESTORED', 'LGPD_PURGE', 'DEVICE_LINKED', 'USER_CREATED'];

const hashToken = token => crypto.createHash('sha256').update(String(token)).digest('hex');
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const cleanName = value =>
    String(value ?? '')
        .replace(/[\x00-\x1f<>]/g, '')
        .trim()
        .replace(/\s+/g, ' ')
        .slice(0, 60);

// Texto da notificação para cada registro do log de auditoria.
function message(entry) {
    const d = entry.detail || {};
    const who = entry.user || 'alguém';
    switch (entry.action) {
        case 'VALIDATION_COMPLETED': {
            const s = d.summary || {};
            const issues = [
                s.divergentes && plural(s.divergentes, 'divergente', 'divergentes'),
                s.faltantes && plural(s.faltantes, 'fora do relatório', 'fora do relatório'),
                s.conferir && plural(s.conferir, 'para conferir', 'para conferir'),
                s.linhasSemXml && plural(s.linhasSemXml, 'linha sem XML', 'linhas sem XML'),
                d.errors && plural(d.errors, 'arquivo com erro', 'arquivos com erro'),
            ].filter(Boolean);
            const total = plural(Number(s.total) || 0, 'nota', 'notas');
            return {
                titulo: issues.length ? 'Validação com pendências' : 'Validação concluída',
                texto: `${total} · ${issues.length ? issues.join(' · ') : 'tudo certo'} — por ${who}`,
                tipo: issues.length ? 'atencao' : 'ok',
                validacao: typeof d.id === 'string' ? d.id : null,
            };
        }
        case 'VALIDATION_FAILED':
            return {
                titulo: 'Validação não concluída',
                texto: `A validação de ${who} falhou. Veja os detalhes no computador.`,
                tipo: 'erro',
            };
        case 'BACKUP_RESTORED':
            return {
                titulo: 'Backup restaurado',
                texto: `${who} restaurou um backup do NEXFIS.`,
                tipo: 'seguranca',
            };
        case 'LGPD_PURGE':
            return {
                titulo: 'Expurgo LGPD realizado',
                texto: `${who} expurgou ${plural(Number(d.validacoes) || 0, 'validação vencida', 'validações vencidas')}.`,
                tipo: 'seguranca',
            };
        case 'DEVICE_LINKED':
            return {
                titulo: 'Novo celular conectado',
                texto: `${cleanName(d.nome) || 'Celular'} — conta de ${who}.`,
                tipo: 'seguranca',
            };
        case 'USER_CREATED':
            return {
                titulo: 'Nova conta no NEXFIS',
                texto: `${who} criou a conta "${cleanName(d.usuario)}".`,
                tipo: 'seguranca',
            };
        default:
            return null;
    }
}

module.exports = function registerDevices(app, { auth, audit, store }) {
    const usable = user => user && user.ativo && String(user.passwordHash).startsWith('scrypt$');

    // Autenticação do app por token (cabeçalho Authorization: Bearer ...).
    function deviceAuth(req, res, next) {
        const match = /^Bearer (nxd_[A-Za-z0-9_-]{43})$/.exec(req.get('authorization') || '');
        const device = match && store.deviceByHash(hashToken(match[1]));
        const user = device && store.getUser(device.username);
        if (!device || !usable(user))
            return res
                .status(401)
                .json({ error: 'Este celular não está mais conectado ao NEXFIS.', code: 'DEVICE_REVOKED' });
        if (!device.ultimoUso || Date.now() - Date.parse(device.ultimoUso) > TOUCH_MS)
            store.deviceTouch(device.id);
        req.device = device;
        req.auth = { username: user.username, nome: user.nome, role: user.role };
        next();
    }

    const view = device => ({
        id: device.id,
        nome: device.nome,
        usuario: device.username,
        nomeUsuario: store.getUser(device.username)?.nome || device.username,
        criadoEm: device.criadoEm,
        ultimoUso: device.ultimoUso,
    });

    // Portal (sessão de login) ----------------------------------------------------
    app.post('/api/dispositivos', auth, (req, res) => {
        const nome = cleanName(req.body?.nome) || 'Celular';
        if (store.deviceList(req.auth.username).length >= MAX_PER_USER)
            return res.status(409).json({
                error: `Você já tem ${MAX_PER_USER} celulares conectados. Desconecte um nas Configurações.`,
            });
        const id = crypto.randomUUID();
        const token = 'nxd_' + crypto.randomBytes(32).toString('base64url');
        store.deviceCreate({ id, username: req.auth.username, nome, tokenHash: hashToken(token) });
        audit('DEVICE_LINKED', req, { dispositivo: id, nome });
        // O cursor começa no fim do log: o celular só recebe o que acontecer daqui para frente.
        res.status(201).json({ id, token, cursor: store.auditMaxSeq() });
    });

    app.get('/api/dispositivos', auth, (req, res) => {
        const todos = req.auth.role === 'admin';
        res.json({ todos, dispositivos: store.deviceList(todos ? null : req.auth.username).map(view) });
    });

    app.delete('/api/dispositivos/:id', auth, (req, res) => {
        const device = store.deviceGet(String(req.params.id));
        if (
            !device ||
            device.revogadoEm ||
            (req.auth.role !== 'admin' && device.username !== req.auth.username)
        )
            return res.status(404).json({ error: 'Celular não encontrado.' });
        store.deviceRevoke(device.id);
        audit('DEVICE_REVOKED', req, { dispositivo: device.id, nome: device.nome, usuario: device.username });
        res.json({ ok: true });
    });

    const actionsFor = role => (role === 'admin' ? [...FOR_EVERYONE, ...FOR_ADMIN] : FOR_EVERYONE);

    // Registros do log -> avisos (as tentativas de login erradas viram um aviso só).
    function buildItems(entries, deviceId) {
        const itens = [];
        let failed = null;
        for (const entry of entries) {
            if (entry.action === 'AUTH_LOGIN_FAILED') {
                if (!failed) {
                    failed = { seq: entry.seq, quando: entry.time, count: 0 };
                    itens.push(failed);
                }
                failed.count++;
                failed.seq = entry.seq;
                failed.quando = entry.time;
                continue;
            }
            failed = null;
            // O próprio celular não precisa ser avisado de que acabou de ser conectado.
            if (deviceId && entry.action === 'DEVICE_LINKED' && entry.detail?.dispositivo === deviceId)
                continue;
            const item = message(entry);
            if (item) itens.push({ seq: entry.seq, quando: entry.time, ...item });
        }
        return itens.map(item =>
            'count' in item
                ? {
                      seq: item.seq,
                      quando: item.quando,
                      titulo: 'Tentativas de login erradas',
                      texto: `${plural(item.count, 'tentativa errada', 'tentativas erradas')} de entrar no NEXFIS.`,
                      tipo: 'seguranca',
                  }
                : item
        );
    }

    // Portal: o sininho do topo (últimos avisos ou só os novos, com ?desde=).
    app.get('/api/notificacoes', auth, (req, res) => {
        const max = store.auditMaxSeq();
        const actions = actionsFor(req.auth.role);
        const since = Number.parseInt(req.query.desde, 10);
        const entries =
            Number.isSafeInteger(since) && since >= 0 && since <= max
                ? store.auditSince(since, actions, 50)
                : store.auditRecent(actions, 30);
        const cursor = entries.length
            ? entries[entries.length - 1].seq
            : Math.min(max, since >= 0 ? since : max);
        res.json({ cursor, itens: buildItems(entries).reverse() });
    });

    // App (token do celular) ------------------------------------------------------
    app.get('/api/app/novidades', deviceAuth, (req, res) => {
        const max = store.auditMaxSeq();
        let since = Number.parseInt(req.query.desde, 10);
        // Cursor inválido ou à frente do log (ex.: depois de restaurar um backup): recomeça do fim.
        if (!Number.isSafeInteger(since) || since < 0 || since > max) since = max;
        const entries = store.auditSince(since, actionsFor(req.auth.role), 50);
        const cursor = entries.length ? entries[entries.length - 1].seq : since;
        res.json({ cursor, mais: entries.length === 50, itens: buildItems(entries, req.device.id) });
    });

    // O app desligou as notificações: o token deixa de valer.
    app.delete('/api/app/dispositivo', deviceAuth, (req, res) => {
        store.deviceRevoke(req.device.id);
        audit('DEVICE_REVOKED', req, { dispositivo: req.device.id, nome: req.device.nome, pelo: 'app' });
        res.json({ ok: true });
    });
};

module.exports.message = message;
