'use strict';
// Login do NEXFIS: contas locais com senha, sessões em cookie e perfis de acesso.
//
// - Senhas guardadas com scrypt (lento de propósito) e sal aleatório; nunca em texto.
// - Sessão em cookie HttpOnly + SameSite=Strict: o JavaScript da página não lê o cookie
//   e outros sites não conseguem usá-lo. As sessões ficam só na memória do serviço.
// - Bloqueio temporário da conta após tentativas erradas. (Todos acessam pelo mesmo
//   endereço local, então bloquear por endereço trancaria todos os usuários.)
const crypto = require('crypto');

const ROLES = {
    admin: 'Administrador',
    operador: 'Operador',
    auditor: 'Auditor',
};
const COOKIE = 'nexfis_sessao';
const IDLE_MS = 30 * 60 * 1000;
const MAX_SESSION_MS = 12 * 60 * 60 * 1000;
const MAX_FAILURES = 5;
const LOCK_MS = 5 * 60 * 1000;
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

const normalizeName = value =>
    String(value ?? '')
        .trim()
        .replace(/\s+/g, ' ');
const validFullName = name =>
    name.length <= 100 && name.split(' ').filter(Boolean).length >= 2 && !/[<>\x00-\x1f]/.test(name);
const normalizeUsername = value =>
    String(value ?? '')
        .trim()
        .toLowerCase();
const validUsername = username => /^[a-z0-9._-]{3,40}$/.test(username);
// Senha numérica: dígitos repetidos ou em sequência (123456..., 987654...) são fáceis de adivinhar.
const obviousDigits = digits =>
    /^(\d)\1+$/.test(digits) ||
    '01234567890123456789'.includes(digits) ||
    '98765432109876543210'.includes(digits);
const passwordProblem = password => {
    if (typeof password !== 'string' || password.length < 10)
        return 'A senha precisa ter pelo menos 10 caracteres.';
    if (password.length > 200) return 'A senha pode ter no máximo 200 caracteres.';
    // Só números: aceita a partir de 10 dígitos (o bloqueio após 5 tentativas impede adivinhar pela tela).
    if (/^\d+$/.test(password)) {
        if (obviousDigits(password)) return 'Evite números repetidos ou em sequência (ex.: 1234567890).';
        return null;
    }
    if (!/[A-Za-zÀ-ÿ]/.test(password) || !/\d/.test(password))
        return 'Use letras e números, ou somente números (mínimo de 10 caracteres).';
    return null;
};

function hashPassword(password) {
    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync(password, salt, 32, SCRYPT);
    return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), hash.toString('base64')].join(
        '$'
    );
}

// Contas antigas (de versões sem este formato) nunca são aceitas.
function verifyPassword(password, stored) {
    const parts = String(stored || '').split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt' || typeof password !== 'string') return false;
    const [, N, r, p, salt, expected] = parts;
    const expectedBuffer = Buffer.from(expected, 'base64');
    const actual = crypto.scryptSync(password, Buffer.from(salt, 'base64'), expectedBuffer.length, {
        N: Number(N),
        r: Number(r),
        p: Number(p),
        maxmem: SCRYPT.maxmem,
    });
    return crypto.timingSafeEqual(actual, expectedBuffer);
}

// Hash usado quando o usuário não existe, para a resposta levar o mesmo tempo.
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

function parseCookies(header) {
    const cookies = {};
    for (const part of String(header || '').split(';')) {
        const index = part.indexOf('=');
        if (index > 0) cookies[part.slice(0, index).trim()] = part.slice(index + 1).trim();
    }
    return cookies;
}

module.exports = function createAuth({ store, audit }) {
    const sessions = new Map();
    const failures = new Map();
    const usable = user => user && user.ativo && String(user.passwordHash).startsWith('scrypt$');
    const configured = () => store.listUsers().some(user => usable(user) && user.role === 'admin');
    const publicUser = user => ({
        usuario: user.username,
        nome: user.nome,
        perfil: user.role,
        ativo: user.ativo,
    });

    function startSession(res, username) {
        const token = crypto.randomBytes(32).toString('base64url');
        const now = Date.now();
        sessions.set(token, { username, created: now, seen: now });
        res.set('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/`);
    }
    function endSession(req, res) {
        const token = parseCookies(req.headers.cookie)[COOKIE];
        if (token) sessions.delete(token);
        res.set('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
    }
    function endSessionsOf(username, except) {
        for (const [token, session] of sessions)
            if (session.username === username && token !== except) sessions.delete(token);
    }
    function currentSession(req) {
        const token = parseCookies(req.headers.cookie)[COOKIE];
        const session = token && sessions.get(token);
        if (!session) return null;
        const now = Date.now();
        if (now - session.seen > IDLE_MS || now - session.created > MAX_SESSION_MS) {
            sessions.delete(token);
            return null;
        }
        // A conta é relida a cada requisição: desativar ou mudar o perfil vale na hora.
        const user = store.getUser(session.username);
        if (!usable(user)) {
            sessions.delete(token);
            return null;
        }
        // Consultas automáticas (sininho de avisos) não contam como uso: a sessão ainda
        // expira depois de 30 minutos sem a pessoa mexer no portal.
        if (req.headers['x-nexfis-background'] !== '1') session.seen = now;
        return { token, user };
    }

    function locked(keys) {
        const now = Date.now();
        return keys.some(key => (failures.get(key)?.until || 0) > now);
    }
    function registerFailure(keys) {
        if (failures.size > 10000) failures.clear();
        for (const key of keys) {
            const entry = failures.get(key) || { count: 0, until: 0 };
            entry.count++;
            if (entry.count >= MAX_FAILURES) {
                entry.until = Date.now() + LOCK_MS;
                entry.count = 0;
            }
            failures.set(key, entry);
        }
    }

    // Middlewares ---------------------------------------------------------------
    function auth(req, res, next) {
        const current = currentSession(req);
        if (!current)
            return res.status(401).json({ error: 'Faça login para continuar.', code: 'LOGIN_REQUIRED' });
        req.auth = { username: current.user.username, nome: current.user.nome, role: current.user.role };
        req.sessionToken = current.token;
        next();
    }
    function admin(req, res, next) {
        if (req.auth.role !== 'admin')
            return res.status(403).json({ error: 'Acesso restrito ao administrador' });
        next();
    }
    function canValidate(req, res, next) {
        if (!['admin', 'operador'].includes(req.auth.role))
            return res.status(403).json({ error: 'Perfil sem permissão para validar' });
        next();
    }

    // Rotas ---------------------------------------------------------------------
    function register(app) {
        app.get('/api/auth/status', (req, res) => {
            const current = currentSession(req);
            res.json({
                configurado: configured(),
                usuario: current ? publicUser(current.user) : null,
                nomeSugerido: configured() ? null : store.getProfile()?.nome_completo || null,
            });
        });

        // Primeiro acesso: cria a conta de administrador. Só funciona enquanto não houver nenhuma.
        app.post('/api/auth/setup', (req, res) => {
            // A criação do primeiro administrador só vale no próprio computador, nunca pela rede de casa.
            if (!/^(localhost|127\.0\.0\.1):\d+$/.test(String(req.headers.host || '').toLowerCase()))
                return res
                    .status(403)
                    .json({ error: 'Crie o primeiro administrador no computador do NEXFIS.' });
            const nome = normalizeName(req.body?.nome);
            const username = normalizeUsername(req.body?.usuario);
            const problem =
                (!validFullName(nome) && 'Informe nome e sobrenome (até 100 caracteres).') ||
                (!validUsername(username) &&
                    'Usuário: 3 a 40 letras minúsculas, números, ponto, hífen ou sublinhado.') ||
                passwordProblem(req.body?.senha);
            if (problem) return res.status(400).json({ error: problem });
            try {
                store.transaction(() => {
                    if (configured()) throw Object.assign(new Error('configured'), { configured: true });
                    const existing = store.getUser(username);
                    const passwordHash = hashPassword(req.body.senha);
                    if (existing)
                        store.updateUser(username, { nome, role: 'admin', ativo: true, passwordHash });
                    else store.createUser({ username, nome, role: 'admin', passwordHash });
                });
            } catch (error) {
                if (error.configured)
                    return res.status(409).json({ error: 'O NEXFIS já tem administrador.' });
                throw error;
            }
            startSession(res, username);
            req.auth = { username, nome, role: 'admin' };
            audit('AUTH_SETUP', req, { usuario: username });
            res.json({ usuario: publicUser(store.getUser(username)) });
        });

        app.post('/api/auth/login', (req, res) => {
            const username = normalizeUsername(req.body?.usuario);
            const keys = ['u:' + username];
            if (locked(keys))
                return res
                    .status(429)
                    .json({ error: 'Muitas tentativas erradas. Aguarde 5 minutos e tente de novo.' });
            const user = store.getUser(username);
            const ok =
                verifyPassword(req.body?.senha, usable(user) ? user.passwordHash : DUMMY_HASH) &&
                usable(user);
            if (!ok) {
                registerFailure(keys);
                audit('AUTH_LOGIN_FAILED', req, { usuario: username.slice(0, 40) });
                return res.status(401).json({ error: 'Usuário ou senha incorretos.' });
            }
            for (const key of keys) failures.delete(key);
            startSession(res, user.username);
            req.auth = { username: user.username, nome: user.nome, role: user.role };
            audit('AUTH_LOGIN', req, {});
            res.json({ usuario: publicUser(user) });
        });

        app.post('/api/auth/logout', auth, (req, res) => {
            audit('AUTH_LOGOUT', req, {});
            endSession(req, res);
            res.json({ ok: true });
        });

        app.post('/api/auth/password', auth, (req, res) => {
            const user = store.getUser(req.auth.username);
            if (!verifyPassword(req.body?.atual, user.passwordHash))
                return res.status(400).json({ error: 'A senha atual está incorreta.' });
            const problem = passwordProblem(req.body?.nova);
            if (problem) return res.status(400).json({ error: problem });
            store.updateUser(user.username, { passwordHash: hashPassword(req.body.nova) });
            endSessionsOf(user.username, req.sessionToken);
            // Senha nova: os celulares conectados precisam ativar as notificações de novo.
            const celulares = store.deviceRevokeAllOf(user.username);
            audit('AUTH_PASSWORD_CHANGED', req, { celularesDesconectados: celulares });
            res.json({ ok: true });
        });

        // Gestão de contas (somente administrador) ----------------------------
        app.get('/api/users', auth, admin, (req, res) => {
            const accounts = store.listUsers().filter(u => String(u.passwordHash).startsWith('scrypt$'));
            res.json({ perfis: ROLES, usuarios: accounts.map(publicUser) });
        });

        app.post('/api/users', auth, admin, (req, res) => {
            const nome = normalizeName(req.body?.nome);
            const username = normalizeUsername(req.body?.usuario);
            const role = String(req.body?.perfil || '');
            const problem =
                (!validFullName(nome) && 'Informe nome e sobrenome (até 100 caracteres).') ||
                (!validUsername(username) &&
                    'Usuário: 3 a 40 letras minúsculas, números, ponto, hífen ou sublinhado.') ||
                (!ROLES[role] && 'Perfil inválido.') ||
                passwordProblem(req.body?.senha);
            if (problem) return res.status(400).json({ error: problem });
            if (store.getUser(username))
                return res.status(409).json({ error: 'Já existe uma conta com esse usuário.' });
            store.createUser({ username, nome, role, passwordHash: hashPassword(req.body.senha) });
            audit('USER_CREATED', req, { usuario: username, perfil: role });
            res.status(201).json({ usuario: publicUser(store.getUser(username)) });
        });

        app.patch('/api/users/:username', auth, admin, (req, res) => {
            const target = store.getUser(normalizeUsername(req.params.username));
            if (!target || !String(target.passwordHash).startsWith('scrypt$'))
                return res.status(404).json({ error: 'Conta não encontrada.' });
            const changes = {};
            if (req.body?.perfil !== undefined) {
                if (!ROLES[req.body.perfil]) return res.status(400).json({ error: 'Perfil inválido.' });
                changes.role = req.body.perfil;
            }
            if (req.body?.ativo !== undefined) changes.ativo = req.body.ativo === true;
            if (req.body?.senha !== undefined) {
                const problem = passwordProblem(req.body.senha);
                if (problem) return res.status(400).json({ error: problem });
                changes.passwordHash = hashPassword(req.body.senha);
            }
            // Nunca deixar o sistema sem um administrador ativo.
            const removesAdmin =
                target.role === 'admin' &&
                target.ativo &&
                (changes.ativo === false || (changes.role && changes.role !== 'admin'));
            const activeAdmins = store.listUsers().filter(u => usable(u) && u.role === 'admin').length;
            if (removesAdmin && activeAdmins <= 1)
                return res.status(409).json({ error: 'Mantenha pelo menos um administrador ativo.' });
            store.updateUser(target.username, changes);
            if (changes.ativo === false || changes.passwordHash) {
                endSessionsOf(target.username);
                store.deviceRevokeAllOf(target.username);
            }
            audit('USER_UPDATED', req, {
                usuario: target.username,
                perfil: changes.role,
                ativo: changes.ativo,
                senhaRedefinida: Boolean(changes.passwordHash),
            });
            res.json({ usuario: publicUser(store.getUser(target.username)) });
        });
    }

    return { auth, admin, canValidate, register, validFullName, normalizeName };
};
