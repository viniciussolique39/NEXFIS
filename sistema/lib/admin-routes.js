'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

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
    const AdmZip = require('adm-zip'), zip = new AdmZip();
    // VACUUM INTO produz snapshot consistente mesmo com WAL ativo.
    const os=require('os'); const backupPath=path.join(require('os').tmpdir(),'NEXFIS_backup_'+crypto.randomUUID()+'.db');
    try { store.db.exec('VACUUM INTO '+"'"+backupPath.replace(/'/g,"''")+"'"); zip.addFile('NEXFIS.db',fs.readFileSync(backupPath)); }
    finally { try {fs.unlinkSync(backupPath);}catch{} }
    const count=1;
    audit('BACKUP_EXPORTED', req, { files: count });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="NEXFIS_backup.zip"');
    res.send(zip.toBuffer());
});

};
