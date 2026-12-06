'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const { migrateSchema } = require('./sqlite-store');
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
            const schema = alias =>
                db
                    .prepare(
                        'SELECT type,name,sql FROM ' +
                            alias +
                            ".sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type,name"
                    )
                    .all();
            const current = schema('main');
            if (JSON.stringify(current) !== JSON.stringify(schema('incoming')))
                throw new Error('Estrutura incompatível com esta versão do NEXFIS.');
            if (db.prepare('PRAGMA incoming.integrity_check').get().integrity_check !== 'ok')
                throw new Error('Banco de backup corrompido.');
            const quote = name => '"' + name.replaceAll('"', '""') + '"';
            const triggers = current.filter(entry => entry.type === 'trigger');
            for (const trigger of triggers) db.exec('DROP TRIGGER main.' + quote(trigger.name));
            // Os celulares conectados não voltam do backup: um celular desconectado depois do
            // backup continuaria desconectado (e os atuais seguem valendo).
            for (const table of current.filter(
                entry => entry.type === 'table' && entry.name !== 'dispositivos'
            )) {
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
    const { auth, admin, audit, DATA, store } = context;
    const backupDir = path.join(DATA, 'backups', 'automaticos');
    function dailyBackup() {
        const day = new Date().toISOString().slice(0, 10);
        const current = path.join(backupDir, 'NEXFIS-' + day + '.db');
        const temporary = current + '.' + crypto.randomUUID() + '.tmp';
        try {
            fs.mkdirSync(backupDir, { recursive: true });
            if (!fs.existsSync(current) && store.db.prepare('SELECT 1 FROM validacoes LIMIT 1').get()) {
                snapshot(store.db, temporary);
                fs.renameSync(temporary, current);
            }
            if (!fs.existsSync(current)) return;
            const files = fs
                .readdirSync(backupDir)
                .filter(name => /^NEXFIS-\d{4}-\d{2}-\d{2}\.db$/.test(name))
                .sort()
                .reverse();
            for (const name of files.slice(7)) fs.unlinkSync(path.join(backupDir, name));
        } catch (error) {
            console.error('[BACKUP_AUTOMATICO]', error.message);
        } finally {
            try {
                fs.rmSync(temporary, { force: true });
            } catch (error) {
                console.error('[BACKUP_AUTOMATICO]', error.message);
            }
        }
    }
    setTimeout(dailyBackup, 10000).unref();
    setInterval(dailyBackup, 60 * 60 * 1000).unref();

    app.get('/api/admin/backup', auth, admin, (req, res) => {
        const zip = new AdmZip();
        // VACUUM INTO produz snapshot consistente mesmo com WAL ativo.
        const backupPath = path.join(require('os').tmpdir(), 'NEXFIS_backup_' + crypto.randomUUID() + '.db');
        try {
            snapshot(store.db, backupPath);
            zip.addFile('NEXFIS.db', fs.readFileSync(backupPath));
        } finally {
            try {
                fs.unlinkSync(backupPath);
            } catch {}
        }
        const count = 1;
        audit('BACKUP_EXPORTED', req, { files: count });
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', 'attachment; filename="NEXFIS_backup.zip"');
        res.send(zip.toBuffer());
    });

    const localRestore = (req, res, next) => {
        // Pela rede de casa os pedidos chegam por um redirecionamento do Windows e parecem locais:
        // o endereço digitado também precisa ser o do próprio computador.
        const host = String(req.headers.host || '').toLowerCase();
        const typedLocal = /^(localhost|127\.0\.0\.1):\d+$/.test(host);
        if (!typedLocal || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress))
            return res.status(403).json({ error: 'Restaure o backup no computador do servidor.' });
        next();
    };
    const backupBody = express.raw({ type: 'application/zip', limit: '256mb' });
    function readBackup(req, res, preview) {
        if (!Buffer.isBuffer(req.body))
            return res.status(400).json({ error: 'Selecione um ZIP de backup do NEXFIS.' });
        const fingerprint = crypto.createHash('sha256').update(req.body).digest('hex');
        if (
            !preview &&
            (req.get('X-Nexfis-Restore') !== 'confirmado' || req.get('X-Nexfis-Backup-Hash') !== fingerprint)
        )
            return res
                .status(400)
                .json({ error: 'Confira a prévia e confirme a restauração do mesmo arquivo.' });
        const temp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'nexfis-restore-'));
        try {
            const entries = new AdmZip(req.body).getEntries();
            if (
                entries.length !== 1 ||
                entries[0].entryName !== 'NEXFIS.db' ||
                entries[0].header.size > 512 * 1024 * 1024
            )
                return res
                    .status(400)
                    .json({ error: 'ZIP de backup inválido ou maior que o limite de restauração.' });
            const entry = entries[0];
            const incoming = path.join(temp, 'NEXFIS.db');
            fs.writeFileSync(incoming, entry.getData());
            // Backups de versões anteriores recebem as mesmas migrações do banco em uso.
            const upgrade = new DatabaseSync(incoming);
            try {
                upgrade.exec('PRAGMA trusted_schema=OFF');
                if (upgrade.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok')
                    throw new Error('Banco de backup corrompido.');
                migrateSchema(upgrade);
            } finally {
                upgrade.close();
            }
            const probe = new DatabaseSync(incoming, { readOnly: true });
            const schema = db =>
                db
                    .prepare(
                        "SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type,name"
                    )
                    .all();
            let validations;
            try {
                probe.exec('PRAGMA trusted_schema=OFF');
                if (JSON.stringify(schema(store.db)) !== JSON.stringify(schema(probe)))
                    throw new Error('Estrutura incompatível com esta versão do NEXFIS.');
                if (probe.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok')
                    throw new Error('Banco de backup corrompido.');
                validations = probe.prepare('SELECT COUNT(*) AS total FROM validacoes').get().total;
            } finally {
                probe.close();
            }

            const backups = path.join(DATA, 'backups');
            if (preview) {
                const date = entry.header.time;
                return res.json({
                    fingerprint,
                    validations,
                    date: date instanceof Date && !isNaN(date) ? date.toISOString() : null,
                    safetyCopyDirectory: backups,
                });
            }
            fs.mkdirSync(backups, { recursive: true });
            const previous = 'antes-da-restauracao-' + crypto.randomUUID() + '.db';
            snapshot(store.db, path.join(backups, previous));
            restore(store.db, incoming);
            audit('BACKUP_RESTORED', req, { previous });
            res.json({ ok: true, previous, safetyCopyPath: path.join(backups, previous) });
        } catch (error) {
            res.status(400).json({
                error: (preview ? 'Falha na prévia: ' : 'Falha na restauração: ') + error.message,
            });
        } finally {
            fs.rmSync(temp, { recursive: true, force: true });
        }
    }
    // LGPD: expurgo das validações que já passaram do prazo de guarda (11 anos).
    app.get('/api/admin/lgpd/expurgo', auth, admin, (req, res) => res.json(store.expiredSummary()));
    app.post('/api/admin/lgpd/expurgo', auth, admin, (req, res) => {
        if (req.body?.confirmar !== 'EXPURGAR')
            return res.status(400).json({ error: 'Digite EXPURGAR para confirmar o expurgo.' });
        const before = store.expiredSummary();
        const result = store.purgeExpired();
        audit('LGPD_PURGE', req, { ...result, maisAntiga: before.maisAntiga, limite: before.limite });
        // Tira os dados apagados também do arquivo de log do SQLite (WAL).
        store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
        res.json(result);
    });

    app.post('/api/admin/restore/preview', auth, admin, localRestore, backupBody, (req, res) =>
        readBackup(req, res, true)
    );
    app.post('/api/admin/restore', auth, admin, localRestore, backupBody, (req, res) =>
        readBackup(req, res, false)
    );
};
