// Armazenamento SQLite local. Requer Node.js 22.13+ (node:sqlite).
'use strict';
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { maskCpf } = require('./privacy');

// Prazo de guarda (LGPD art. 16, I): o XML de documento fiscal eletrônico deve ser guardado por
// 132 meses (Ajuste SINIEF 2/2025). Antes disso o banco recusa a exclusão, mesmo por SQL direto.
const RETENTION_MONTHS = 132;
const PROTECT_VALIDATIONS_DELETE = `CREATE TRIGGER IF NOT EXISTS proteger_validacoes_delete BEFORE DELETE ON validacoes WHEN julianday(OLD.data) IS NULL OR julianday(OLD.data) > julianday('now','-${RETENTION_MONTHS} months') BEGIN SELECT RAISE(ABORT,'Historico NEXFIS protegido: exclusao permitida somente apos o prazo de guarda de 11 anos'); END;`;

function maskRecord(record) {
    for (const doc of record?.results || [])
        if (doc && typeof doc.cnpjDestinatario === 'string')
            doc.cnpjDestinatario = maskCpf(doc.cnpjDestinatario);
    return record;
}

// Migrações de estrutura idempotentes. Usadas no banco em uso e também na cópia de um backup
// antigo antes da restauração, para que backups anteriores continuem restauráveis.
// A tabela usuarios é sempre alterada por ALTER TABLE (nunca recriada) para manter o SQL
// registrado em sqlite_schema idêntico entre bancos novos e migrados.
// O trigger de exclusão antigo (sem prazo) é trocado pelo que respeita o prazo de guarda.
function migrateSchema(db) {
    const columns = new Set(
        db
            .prepare('PRAGMA table_info(usuarios)')
            .all()
            .map(c => c.name)
    );
    if (!columns.has('nome_completo')) db.exec('ALTER TABLE usuarios ADD COLUMN nome_completo TEXT');
    if (!columns.has('ativo')) db.exec('ALTER TABLE usuarios ADD COLUMN ativo INTEGER NOT NULL DEFAULT 1');
    if (!columns.has('criado_em')) db.exec('ALTER TABLE usuarios ADD COLUMN criado_em TEXT');
    const trigger = db
        .prepare("SELECT sql FROM sqlite_schema WHERE type='trigger' AND name='proteger_validacoes_delete'")
        .get();
    if (trigger && !trigger.sql.includes('julianday')) {
        db.exec('DROP TRIGGER proteger_validacoes_delete');
        db.exec(PROTECT_VALIDATIONS_DELETE);
    }
    // Celulares com notificações: só o hash do token fica guardado.
    db.exec(
        'CREATE TABLE IF NOT EXISTS dispositivos (id TEXT PRIMARY KEY, username TEXT NOT NULL, nome TEXT NOT NULL, token_hash TEXT UNIQUE NOT NULL, criado_em TEXT NOT NULL, ultimo_uso TEXT, revogado_em TEXT)'
    );
}

function openStore(dataDir) {
    fs.mkdirSync(dataDir, { recursive: true });
    const db = new DatabaseSync(path.join(dataDir, 'NEXFIS.db'));
    db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON; PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS usuarios (username TEXT PRIMARY KEY, password_hash TEXT NOT NULL, role TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS validacoes (id TEXT PRIMARY KEY, data TEXT NOT NULL, usuario TEXT, relatorio TEXT, resumo_json TEXT NOT NULL, registro_json TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS idx_validacoes_data ON validacoes(data DESC);
 CREATE TABLE IF NOT EXISTS idempotencia (fingerprint TEXT PRIMARY KEY, id TEXT NOT NULL, time TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS recuperacao_senha (username TEXT PRIMARY KEY, hash TEXT NOT NULL, expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS auditoria (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, time TEXT NOT NULL, usuario TEXT, ip TEXT, action TEXT NOT NULL, detail_json TEXT NOT NULL, previous_hash TEXT NOT NULL, hash TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS configuracoes (chave TEXT PRIMARY KEY, valor_json TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS migracoes (nome TEXT PRIMARY KEY, realizado_em TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS perfil_instalacao (id INTEGER PRIMARY KEY CHECK(id=1), nome_completo TEXT NOT NULL, atualizado_em TEXT NOT NULL);`);
    // Registros fiscais e trilha de auditoria sao append-only, inclusive para acesso SQL comum.
    // Exceção única: validações além do prazo de guarda podem ser expurgadas (purgeExpired).
    db.exec(PROTECT_VALIDATIONS_DELETE);
    db.exec(`CREATE TRIGGER IF NOT EXISTS proteger_validacoes_update BEFORE UPDATE ON validacoes BEGIN SELECT RAISE(ABORT,'Historico NEXFIS protegido: alteracao proibida'); END;
 CREATE TRIGGER IF NOT EXISTS proteger_auditoria_delete BEFORE DELETE ON auditoria BEGIN SELECT RAISE(ABORT,'Auditoria NEXFIS protegida: exclusao proibida'); END;
 CREATE TRIGGER IF NOT EXISTS proteger_auditoria_update BEFORE UPDATE ON auditoria BEGIN SELECT RAISE(ABORT,'Auditoria NEXFIS protegida: alteracao proibida'); END;`);
    const getProfile = () =>
        db.prepare('SELECT nome_completo, atualizado_em FROM perfil_instalacao WHERE id=1').get() || null;
    const setProfile = name =>
        transaction(() => {
            db.prepare(
                'INSERT INTO perfil_instalacao(id,nome_completo,atualizado_em) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET nome_completo=excluded.nome_completo,atualizado_em=excluded.atualizado_em'
            ).run(name, new Date().toISOString());
            return getProfile();
        });
    const transaction = fn => {
        db.exec('BEGIN IMMEDIATE');
        try {
            const v = fn();
            db.exec('COMMIT');
            return v;
        } catch (e) {
            db.exec('ROLLBACK');
            throw e;
        }
    };
    const json = s => JSON.parse(s);
    const history = () =>
        db
            .prepare('SELECT id,data,usuario,relatorio,resumo_json FROM validacoes ORDER BY data DESC')
            .all()
            .map(r => ({
                id: r.id,
                data: r.data,
                usuario: r.usuario,
                relatorio: r.relatorio,
                resumo: json(r.resumo_json),
            }));
    const getValidation = id => {
        const r = db.prepare('SELECT registro_json FROM validacoes WHERE id=?').get(id);
        // Validações antigas guardam o CPF inteiro; a resposta já sai mascarada.
        return r ? maskRecord(json(r.registro_json)) : null;
    };
    const putValidation = (record, saveFiles) =>
        transaction(() => {
            db.prepare(
                'INSERT INTO validacoes(id,data,usuario,relatorio,resumo_json,registro_json) VALUES(?,?,?,?,?,?)'
            ).run(
                record.id,
                record.data,
                record.usuario || null,
                record.relatorio || null,
                JSON.stringify(record.resumo),
                JSON.stringify(record)
            );
            saveFiles?.();
        });
    const readUsers = () =>
        db
            .prepare('SELECT username,password_hash,role FROM usuarios ORDER BY username')
            .all()
            .map(r => ({ username: r.username, passwordHash: r.password_hash, role: r.role }));
    const saveUsers = users =>
        transaction(() => {
            db.exec('DELETE FROM usuarios');
            const insert = db.prepare('INSERT INTO usuarios(username,password_hash,role) VALUES(?,?,?)');
            for (const u of users) insert.run(u.username, u.passwordHash, u.role);
        });
    const getRecovery = () => {
        const r = db.prepare('SELECT username,hash,expires FROM recuperacao_senha LIMIT 1').get();
        return r || null;
    };
    const setRecovery = r =>
        transaction(() => {
            db.exec('DELETE FROM recuperacao_senha');
            db.prepare('INSERT INTO recuperacao_senha(username,hash,expires) VALUES(?,?,?)').run(
                r.username,
                r.hash,
                r.expires
            );
        });
    const clearRecovery = () => db.exec('DELETE FROM recuperacao_senha');
    const getIdempotency = key => db.prepare('SELECT id,time FROM idempotencia WHERE fingerprint=?').get(key);
    const setIdempotency = (key, id, time) =>
        transaction(() => {
            db.prepare(
                'INSERT INTO idempotencia(fingerprint,id,time) VALUES(?,?,?) ON CONFLICT(fingerprint) DO UPDATE SET id=excluded.id,time=excluded.time'
            ).run(key, id, time);
            db.exec(
                'DELETE FROM idempotencia WHERE fingerprint NOT IN (SELECT fingerprint FROM idempotencia ORDER BY time DESC LIMIT 1000)'
            );
        });
    const auditLast = () =>
        db.prepare('SELECT hash FROM auditoria ORDER BY seq DESC LIMIT 1').get()?.hash || 'GENESIS';
    const auditAppend = r =>
        db
            .prepare(
                'INSERT INTO auditoria(id,time,usuario,ip,action,detail_json,previous_hash,hash) VALUES(?,?,?,?,?,?,?,?)'
            )
            .run(r.id, r.time, r.user, r.ip, r.action, JSON.stringify(r.detail), r.previousHash, r.hash);
    const auditList = limit =>
        db
            .prepare('SELECT * FROM auditoria ORDER BY seq DESC LIMIT ?')
            .all(limit)
            .map(r => ({
                id: r.id,
                time: r.time,
                user: r.usuario,
                ip: r.ip,
                action: r.action,
                detail: json(r.detail_json),
                previousHash: r.previous_hash,
                hash: r.hash,
            }));
    const auditAll = () =>
        db
            .prepare('SELECT * FROM auditoria ORDER BY seq')
            .all()
            .map(r => ({
                id: r.id,
                time: r.time,
                user: r.usuario,
                ip: r.ip,
                action: r.action,
                detail: json(r.detail_json),
                previousHash: r.previous_hash,
                hash: r.hash,
            }));
    const migrateLegacy = () => {
        if (db.prepare('SELECT 1 FROM migracoes WHERE nome=?').get('json-v1')) return;
        // JSONs legados são somente leitura; erro de parsing interrompe a migração.
        const read = (f, fallback) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : fallback);
        const users = read(path.join(dataDir, 'users.json'), []);
        const summaries = read(path.join(dataDir, 'historico.json'), []);
        const idem = read(path.join(dataDir, 'idempotencia.json'), {});
        const recovery = read(path.join(dataDir, 'recuperacao-senha.json'), null);
        const detailsDir = path.join(dataDir, 'validacoes');
        const details = fs.existsSync(detailsDir)
            ? fs
                  .readdirSync(detailsDir)
                  .filter(n => n.endsWith('.json'))
                  .map(n => read(path.join(detailsDir, n), null))
            : [];
        const auditFile = path.join(dataDir, 'auditoria.jsonl');
        const audits = fs.existsSync(auditFile)
            ? fs.readFileSync(auditFile, 'utf8').split(/\r?\n/).filter(Boolean).map(json)
            : [];
        if (!Array.isArray(users) || !Array.isArray(summaries))
            throw Error('Arquivos JSON legados com estrutura inválida');
        transaction(() => {
            const insertUser = db.prepare(
                'INSERT OR IGNORE INTO usuarios(username,password_hash,role) VALUES(?,?,?)'
            );
            for (const u of users) insertUser.run(u.username, u.passwordHash, u.role);
            const insertVal = db.prepare(
                'INSERT OR IGNORE INTO validacoes(id,data,usuario,relatorio,resumo_json,registro_json) VALUES(?,?,?,?,?,?)'
            );
            const byId = new Map(summaries.filter(x => x?.id).map(x => [x.id, x]));
            for (const d of details) {
                if (!d?.id || !d.resumo) throw Error('Detalhe de validação legado inválido');
                byId.set(d.id, d);
            }
            for (const r of byId.values()) {
                if (!r.resumo) throw Error('Resumo de validação legado inválido');
                insertVal.run(
                    r.id,
                    r.data || new Date(0).toISOString(),
                    r.usuario || null,
                    r.relatorio || null,
                    JSON.stringify(r.resumo),
                    JSON.stringify(r)
                );
            }
            const insertIdem = db.prepare(
                'INSERT OR IGNORE INTO idempotencia(fingerprint,id,time) VALUES(?,?,?)'
            );
            for (const [k, v] of Object.entries(idem))
                if (v?.id) insertIdem.run(k, v.id, v.time || new Date(0).toISOString());
            if (recovery)
                db.prepare(
                    'INSERT OR IGNORE INTO recuperacao_senha(username,hash,expires) VALUES(?,?,?)'
                ).run(recovery.username, recovery.hash, recovery.expires);
            const insertAudit = db.prepare(
                'INSERT OR IGNORE INTO auditoria(id,time,usuario,ip,action,detail_json,previous_hash,hash) VALUES(?,?,?,?,?,?,?,?)'
            );
            for (const a of audits)
                insertAudit.run(
                    a.id,
                    a.time,
                    a.user || null,
                    a.ip || null,
                    a.action,
                    JSON.stringify(a.detail || {}),
                    a.previousHash,
                    a.hash
                );
            db.prepare('INSERT INTO migracoes(nome,realizado_em) VALUES(?,?)').run(
                'json-v1',
                new Date().toISOString()
            );
        });
    };
    migrateLegacy();
    migrateSchema(db);

    // Contas de acesso (login). A senha nunca é armazenada, apenas o hash.
    const userRow = r =>
        r && {
            username: r.username,
            nome: r.nome_completo || r.username,
            role: r.role,
            ativo: r.ativo === 1,
            passwordHash: r.password_hash,
            criadoEm: r.criado_em,
        };
    const getUser = username =>
        userRow(db.prepare('SELECT * FROM usuarios WHERE username=?').get(String(username || '')));
    const listUsers = () => db.prepare('SELECT * FROM usuarios ORDER BY username').all().map(userRow);
    const createUser = ({ username, nome, role, passwordHash }) =>
        db
            .prepare(
                'INSERT INTO usuarios(username,password_hash,role,nome_completo,ativo,criado_em) VALUES(?,?,?,?,1,?)'
            )
            .run(username, passwordHash, role, nome, new Date().toISOString());
    const updateUser = (username, changes) => {
        const columns = {
            role: 'role',
            ativo: 'ativo',
            passwordHash: 'password_hash',
            nome: 'nome_completo',
        };
        for (const [key, column] of Object.entries(columns)) {
            if (!(key in changes)) continue;
            const value = key === 'ativo' ? (changes.ativo ? 1 : 0) : changes[key];
            db.prepare(`UPDATE usuarios SET ${column}=? WHERE username=?`).run(value, username);
        }
    };
    // Expurgo LGPD: remove validações além do prazo de guarda e os arquivos que só elas usavam.
    const expiredWhere = `julianday(data) <= julianday('now','-${RETENTION_MONTHS} months')`;
    const expiredSummary = () => {
        const row = db
            .prepare(
                `SELECT COUNT(*) AS total, MIN(data) AS maisAntiga FROM validacoes WHERE ${expiredWhere}`
            )
            .get();
        const cutoff = db.prepare(`SELECT datetime('now','-${RETENTION_MONTHS} months') AS limite`).get();
        return {
            validacoes: row.total,
            maisAntiga: row.maisAntiga || null,
            limite: cutoff.limite.replace(' ', 'T') + 'Z',
            prazoMeses: RETENTION_MONTHS,
        };
    };
    const purgeExpired = () =>
        transaction(() => {
            const ids = db
                .prepare(`SELECT id FROM validacoes WHERE ${expiredWhere}`)
                .all()
                .map(r => r.id);
            if (!ids.length) return { validacoes: 0, arquivos: 0 };
            const remove = db.prepare('DELETE FROM validacoes WHERE id=?');
            const unlink = db.prepare('DELETE FROM configuracoes WHERE chave=?');
            for (const id of ids) {
                remove.run(id);
                unlink.run('empresa:vinculo:' + id);
            }
            db.exec('DELETE FROM idempotencia WHERE id NOT IN (SELECT id FROM validacoes)');
            const used = new Set();
            const hex = /^[a-f0-9]{64}$/i;
            for (const row of db.prepare('SELECT registro_json FROM validacoes').iterate()) {
                const record = JSON.parse(row.registro_json);
                for (const doc of record.results || []) if (hex.test(doc?.hash || '')) used.add(doc.hash);
                for (const file of [...(record.batch?.xmls || []), ...(record.batch?.report || [])])
                    if (hex.test(file?.digest || '')) used.add(file.digest);
                if (hex.test(record.arquivoRelatorio?.digest || '')) used.add(record.arquivoRelatorio.digest);
            }
            let arquivos = 0;
            const blobs = db
                .prepare("SELECT chave FROM configuracoes WHERE chave GLOB 'empresa:arquivo:*'")
                .all();
            for (const { chave } of blobs)
                if (!used.has(chave.slice('empresa:arquivo:'.length))) {
                    unlink.run(chave);
                    arquivos++;
                }
            return { validacoes: ids.length, arquivos };
        });
    // Onde uma nota (chave de 44 dígitos) aparece no histórico, da validação mais recente para a mais antiga.
    const findByKey = (key, limit = 30) => {
        const rows = db
            .prepare(
                'SELECT registro_json FROM validacoes WHERE instr(registro_json, ?) > 0 ORDER BY data DESC LIMIT ?'
            )
            .all(key, limit);
        return rows
            .map(row => maskRecord(json(row.registro_json)))
            .map(record => ({ record, doc: (record.results || []).find(doc => doc?.chave === key) }))
            .filter(item => item.doc);
    };
    // Celulares conectados (notificações do app). ------------------------------
    const deviceRow = r =>
        r && {
            id: r.id,
            username: r.username,
            nome: r.nome,
            criadoEm: r.criado_em,
            ultimoUso: r.ultimo_uso,
            revogadoEm: r.revogado_em,
        };
    const deviceCreate = ({ id, username, nome, tokenHash }) =>
        db
            .prepare('INSERT INTO dispositivos(id,username,nome,token_hash,criado_em) VALUES(?,?,?,?,?)')
            .run(id, username, nome, tokenHash, new Date().toISOString());
    const deviceByHash = hash =>
        deviceRow(
            db.prepare('SELECT * FROM dispositivos WHERE token_hash=? AND revogado_em IS NULL').get(hash)
        );
    const deviceGet = id => deviceRow(db.prepare('SELECT * FROM dispositivos WHERE id=?').get(id));
    const deviceList = username =>
        (username
            ? db
                  .prepare(
                      'SELECT * FROM dispositivos WHERE revogado_em IS NULL AND username=? ORDER BY criado_em DESC'
                  )
                  .all(username)
            : db.prepare('SELECT * FROM dispositivos WHERE revogado_em IS NULL ORDER BY criado_em DESC').all()
        ).map(deviceRow);
    const deviceTouch = id =>
        db.prepare('UPDATE dispositivos SET ultimo_uso=? WHERE id=?').run(new Date().toISOString(), id);
    const deviceRevoke = id =>
        db
            .prepare('UPDATE dispositivos SET revogado_em=? WHERE id=? AND revogado_em IS NULL')
            .run(new Date().toISOString(), id).changes;
    const deviceRevokeAllOf = username =>
        db
            .prepare('UPDATE dispositivos SET revogado_em=? WHERE username=? AND revogado_em IS NULL')
            .run(new Date().toISOString(), username).changes;
    const auditMaxSeq = () => db.prepare('SELECT MAX(seq) AS seq FROM auditoria').get()?.seq || 0;
    const auditSince = (seq, actions, limit = 50) =>
        db
            .prepare(
                `SELECT seq,time,usuario,action,detail_json FROM auditoria WHERE seq>? AND action IN (${actions
                    .map(() => '?')
                    .join(',')}) ORDER BY seq LIMIT ?`
            )
            .all(seq, ...actions, limit)
            .map(r => ({
                seq: r.seq,
                time: r.time,
                user: r.usuario,
                action: r.action,
                detail: json(r.detail_json),
            }));
    const auditRecent = (actions, limit = 30) =>
        auditSince(
            db
                .prepare(
                    `SELECT COALESCE(MIN(seq) - 1, 0) AS seq FROM (SELECT seq FROM auditoria WHERE action IN (${actions
                        .map(() => '?')
                        .join(',')}) ORDER BY seq DESC LIMIT ?)`
                )
                .get(...actions, limit).seq,
            actions,
            limit
        );
    return {
        auditRecent,
        deviceCreate,
        deviceByHash,
        deviceGet,
        deviceList,
        deviceTouch,
        deviceRevoke,
        deviceRevokeAllOf,
        auditMaxSeq,
        auditSince,
        findByKey,
        expiredSummary,
        purgeExpired,
        getUser,
        listUsers,
        createUser,
        updateUser,
        db,
        transaction,
        getProfile,
        setProfile,
        history,
        getValidation,
        putValidation,
        readUsers,
        saveUsers,
        getRecovery,
        setRecovery,
        clearRecovery,
        getIdempotency,
        setIdempotency,
        auditLast,
        auditAppend,
        auditList,
        auditAll,
    };
}
module.exports = { openStore, migrateSchema, RETENTION_MONTHS };
