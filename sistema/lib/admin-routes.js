'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const AdmZip = require('adm-zip');
const express = require('express');

function snapshot(db, filename) {
    db.prepare('VACUUM INTO ?').run(filename);
}

function restore(db, incoming) {
    db.prepare('ATTACH DATABASE ? AS incoming').run(incoming);
    try {
        db.exec('PRAGMA trusted_schema=OFF; BEGIN IMMEDIATE');
        try {
            const schema = alias => db.prepare(
                "SELECT type,name,sql FROM " + alias + ".sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type,name"
            ).all();
            const current = schema('main');
            if (JSON.stringify(current) !== JSON.stringify(schema('incoming')))
                throw new Error('Estrutura incompatível com esta versão do NEXFIS.');
            if (db.prepare('PRAGMA incoming.integrity_check').get().integrity_check !== 'ok')
                throw new Error('Banco de backup corrompido.');
            const quote = name => '"' + name.replaceAll('"', '""') + '"';
            const triggers = current.filter(entry => entry.type === 'trigger');
            for (const trigger of triggers) db.exec('DROP TRIGGER main.' + quote(trigger.name));
            for (const table of current.filter(entry => entry.type === 'table')) {
                const name = quote(table.name);
                db.exec('DELETE FROM main.' + name);
                db.exec('INSERT INTO main.' + name + ' SELECT * FROM incoming.' + name);
            }
            for (const trigger of triggers) db.exec(trigger.sql);
            db.exec('COMMIT');
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
    } finally {
        db.exec('DETACH DATABASE incoming');
    }
}

module.exports = function registerAdminRoutes(app, context) {
  const { auth, admin, readUsers, cleanUsername, FIXED_USERNAME, hashPassword, saveUsers, sessions, audit, DATA, store } = context;
// Administração: perfis, empresas e cópia de segurança dos dados locais.
app.get('/api/admin/users', auth, admin, (req, res) => res.json(readUsers().map(({ username, role }) => ({ username, role }))));
// 5.00.06e: gerenciamento de múltiplos usuários desativado.
// Endpoint legado de listagem permanece disponível para compatibilidade.
app.post('/api/admin/users', auth, admin, (req, res) => res.status(403).json({ error: 'Criação de usuários desativada nesta versão' }));
app.delete('/api/admin/users/:username', auth, admin, (req, res) => res.status(403).json({ error: 'Exclusão de usuários desativada nesta versão' }));
app.patch('/api/admin/users/:username', auth, admin, (req, res) => {
    if (cleanUsername(req.params.username) !== FIXED_USERNAME)
        return res.status(403).json({ error: 'Somente a senha do administrador inicial pode ser alterada' });
    const password = req.body?.password;
    if (typeof password !== 'string' || password.length !== 7 || req.body?.role !== undefined)
        return res.status(400).json({ error: 'Informe somente a nova senha, com exatamente 7 caracteres' });
    const users = readUsers(), u = users.find(x => x.username === FIXED_USERNAME);
    if (!u)
        return res.status(404).json({ error: 'Administrador não encontrado' });
    u.passwordHash = hashPassword(password);
    saveUsers(users);
    for (const [token, session] of sessions) {
        if (session.username === FIXED_USERNAME)
            sessions.delete(token);
    }
    audit('ADMIN_PASSWORD_CHANGED', req, { username: FIXED_USERNAME });
    res.json({ ok: true });
});
app.get('/api/admin/backup', auth, admin, (req, res) => {
    const zip = new AdmZip();
    // VACUUM INTO produz snapshot consistente mesmo com WAL ativo.
    const backupPath=path.join(require('os').tmpdir(),'NEXFIS_backup_'+crypto.randomUUID()+'.db');
    try { snapshot(store.db, backupPath); zip.addFile('NEXFIS.db',fs.readFileSync(backupPath)); }
    finally { try {fs.unlinkSync(backupPath);}catch{} }
    const count=1;
    audit('BACKUP_EXPORTED', req, { files: count });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="NEXFIS_backup.zip"');
    res.send(zip.toBuffer());
});

const localRestore = (req,res,next) => {
    if (!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))
        return res.status(403).json({error:'Restaure o backup no computador do servidor.'});
    next();
};
const backupBody = express.raw({type:'application/zip',limit:'256mb'});
function readBackup(req,res,preview) {
    if (!Buffer.isBuffer(req.body))
        return res.status(400).json({error:'Selecione um ZIP de backup do NEXFIS.'});
    const fingerprint = crypto.createHash('sha256').update(req.body).digest('hex');
    if (!preview && (req.get('X-Nexfis-Restore') !== 'confirmado' || req.get('X-Nexfis-Backup-Hash') !== fingerprint))
        return res.status(400).json({error:'Confira a prévia e confirme a restauração do mesmo arquivo.'});
    const temp = fs.mkdtempSync(path.join(require('os').tmpdir(),'nexfis-restore-'));
    try {
        const entries = new AdmZip(req.body).getEntries();
        if (entries.length !== 1 || entries[0].entryName !== 'NEXFIS.db' || entries[0].header.size > 512*1024*1024)
            return res.status(400).json({error:'ZIP de backup inválido ou maior que o limite de restauração.'});
        const entry = entries[0];
        const incoming = path.join(temp,'NEXFIS.db');
        fs.writeFileSync(incoming,entry.getData());
        const probe = new DatabaseSync(incoming,{readOnly:true});
        const schema = db => db.prepare(
            "SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type,name"
        ).all();
        let validations;
        try {
            probe.exec('PRAGMA trusted_schema=OFF');
            if (JSON.stringify(schema(store.db)) !== JSON.stringify(schema(probe)))
                throw new Error('Estrutura incompatível com esta versão do NEXFIS.');
            if (probe.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok')
                throw new Error('Banco de backup corrompido.');
            validations = probe.prepare('SELECT COUNT(*) AS total FROM validacoes').get().total;
        } finally { probe.close(); }

        const backups = path.join(DATA,'backups');
        if (preview) {
            const date = entry.header.time;
            return res.json({fingerprint, validations, date: date instanceof Date && !isNaN(date) ? date.toISOString() : null,
                safetyCopyDirectory: backups});
        }
        fs.mkdirSync(backups,{recursive:true});
        const previous = 'antes-da-restauracao-' + crypto.randomUUID() + '.db';
        snapshot(store.db,path.join(backups,previous));
        restore(store.db,incoming);
        sessions.clear();
        audit('BACKUP_RESTORED',req,{previous});
        res.json({ok:true,previous,safetyCopyPath:path.join(backups,previous)});
    } catch (error) {
        res.status(400).json({error:(preview ? 'Falha na prévia: ' : 'Falha na restauração: ') + error.message});
    } finally {
        fs.rmSync(temp,{recursive:true,force:true});
    }
}
app.post('/api/admin/restore/preview', auth, admin, localRestore, backupBody, (req,res) => readBackup(req,res,true));
app.post('/api/admin/restore', auth, admin, localRestore, backupBody, (req,res) => readBackup(req,res,false));
};
