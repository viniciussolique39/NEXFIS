// Armazenamento SQLite local. Requer Node.js 22.13+ (node:sqlite).
'use strict';
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
function openStore(dataDir) {
 fs.mkdirSync(dataDir,{recursive:true});
 const db = new DatabaseSync(path.join(dataDir,'NEXFIS.db'));
 db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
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
 db.exec(`CREATE TRIGGER IF NOT EXISTS proteger_validacoes_delete BEFORE DELETE ON validacoes BEGIN SELECT RAISE(ABORT,'Historico NEXFIS protegido: exclusao proibida'); END;
 CREATE TRIGGER IF NOT EXISTS proteger_validacoes_update BEFORE UPDATE ON validacoes BEGIN SELECT RAISE(ABORT,'Historico NEXFIS protegido: alteracao proibida'); END;
 CREATE TRIGGER IF NOT EXISTS proteger_auditoria_delete BEFORE DELETE ON auditoria BEGIN SELECT RAISE(ABORT,'Auditoria NEXFIS protegida: exclusao proibida'); END;
 CREATE TRIGGER IF NOT EXISTS proteger_auditoria_update BEFORE UPDATE ON auditoria BEGIN SELECT RAISE(ABORT,'Auditoria NEXFIS protegida: alteracao proibida'); END;`);
 const getProfile = () => db.prepare('SELECT nome_completo, atualizado_em FROM perfil_instalacao WHERE id=1').get() || null;
 const setProfile = (name) => transaction(() => {db.prepare('INSERT INTO perfil_instalacao(id,nome_completo,atualizado_em) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET nome_completo=excluded.nome_completo,atualizado_em=excluded.atualizado_em').run(name,new Date().toISOString());return getProfile();});
 const transaction = fn => {db.exec('BEGIN IMMEDIATE');try {const v=fn();db.exec('COMMIT');return v;}catch(e){db.exec('ROLLBACK');throw e;}};
 const json = (s)=>JSON.parse(s);
 const history = ()=>db.prepare('SELECT id,data,usuario,relatorio,resumo_json FROM validacoes ORDER BY data DESC').all().map(r=>({id:r.id,data:r.data,usuario:r.usuario,relatorio:r.relatorio,resumo:json(r.resumo_json)}));
 const getValidation = id => {const r=db.prepare('SELECT registro_json FROM validacoes WHERE id=?').get(id);return r?json(r.registro_json):null;};
 const putValidation = (record, saveFiles) => transaction(()=>{db.prepare('INSERT INTO validacoes(id,data,usuario,relatorio,resumo_json,registro_json) VALUES(?,?,?,?,?,?)').run(record.id,record.data,record.usuario||null,record.relatorio||null,JSON.stringify(record.resumo),JSON.stringify(record));saveFiles?.();});
 const readUsers = ()=>db.prepare('SELECT username,password_hash,role FROM usuarios ORDER BY username').all().map(r=>({username:r.username,passwordHash:r.password_hash,role:r.role}));
 const saveUsers = users=>transaction(()=>{db.exec('DELETE FROM usuarios');const insert=db.prepare('INSERT INTO usuarios(username,password_hash,role) VALUES(?,?,?)');for(const u of users)insert.run(u.username,u.passwordHash,u.role);});
 const getRecovery = ()=>{const r=db.prepare('SELECT username,hash,expires FROM recuperacao_senha LIMIT 1').get();return r||null;};
 const setRecovery = r=>transaction(()=>{db.exec('DELETE FROM recuperacao_senha');db.prepare('INSERT INTO recuperacao_senha(username,hash,expires) VALUES(?,?,?)').run(r.username,r.hash,r.expires);});
 const clearRecovery = ()=>db.exec('DELETE FROM recuperacao_senha');
 const getIdempotency = key => db.prepare('SELECT id,time FROM idempotencia WHERE fingerprint=?').get(key);
 const setIdempotency = (key,id,time)=>transaction(()=>{db.prepare('INSERT INTO idempotencia(fingerprint,id,time) VALUES(?,?,?) ON CONFLICT(fingerprint) DO UPDATE SET id=excluded.id,time=excluded.time').run(key,id,time);db.exec('DELETE FROM idempotencia WHERE fingerprint NOT IN (SELECT fingerprint FROM idempotencia ORDER BY time DESC LIMIT 1000)');});
 const auditLast = ()=>db.prepare('SELECT hash FROM auditoria ORDER BY seq DESC LIMIT 1').get()?.hash||'GENESIS';
 const auditAppend = r=>db.prepare('INSERT INTO auditoria(id,time,usuario,ip,action,detail_json,previous_hash,hash) VALUES(?,?,?,?,?,?,?,?)').run(r.id,r.time,r.user,r.ip,r.action,JSON.stringify(r.detail),r.previousHash,r.hash);
 const auditList = limit=>db.prepare('SELECT * FROM auditoria ORDER BY seq DESC LIMIT ?').all(limit).map(r=>({id:r.id,time:r.time,user:r.usuario,ip:r.ip,action:r.action,detail:json(r.detail_json),previousHash:r.previous_hash,hash:r.hash}));
 const auditAll = ()=>db.prepare('SELECT * FROM auditoria ORDER BY seq').all().map(r=>({id:r.id,time:r.time,user:r.usuario,ip:r.ip,action:r.action,detail:json(r.detail_json),previousHash:r.previous_hash,hash:r.hash}));
 const migrateLegacy = ()=>{
  if(db.prepare('SELECT 1 FROM migracoes WHERE nome=?').get('json-v1'))return;
  // JSONs legados são somente leitura; erro de parsing interrompe a migração.
  const read=(f,fallback)=>fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):fallback;
  const users=read(path.join(dataDir,'users.json'),[]);
  const summaries=read(path.join(dataDir,'historico.json'),[]);
  const idem=read(path.join(dataDir,'idempotencia.json'),{});
  const recovery=read(path.join(dataDir,'recuperacao-senha.json'),null);
  const detailsDir=path.join(dataDir,'validacoes');
  const details=fs.existsSync(detailsDir)?fs.readdirSync(detailsDir).filter(n=>n.endsWith('.json')).map(n=>read(path.join(detailsDir,n),null)):[];
  const auditFile=path.join(dataDir,'auditoria.jsonl');
  const audits=fs.existsSync(auditFile)?fs.readFileSync(auditFile,'utf8').split(/\r?\n/).filter(Boolean).map(json):[];
  if(!Array.isArray(users)||!Array.isArray(summaries))throw Error('Arquivos JSON legados com estrutura inválida');
  transaction(()=>{
   const insertUser=db.prepare('INSERT OR IGNORE INTO usuarios(username,password_hash,role) VALUES(?,?,?)');
   for(const u of users)insertUser.run(u.username,u.passwordHash,u.role);
   const insertVal=db.prepare('INSERT OR IGNORE INTO validacoes(id,data,usuario,relatorio,resumo_json,registro_json) VALUES(?,?,?,?,?,?)');
   const byId=new Map(summaries.filter(x=>x?.id).map(x=>[x.id,x]));
   for(const d of details){if(!d?.id||!d.resumo)throw Error('Detalhe de validação legado inválido');byId.set(d.id,d);}
   for(const r of byId.values()){if(!r.resumo)throw Error('Resumo de validação legado inválido');insertVal.run(r.id,r.data||new Date(0).toISOString(),r.usuario||null,r.relatorio||null,JSON.stringify(r.resumo),JSON.stringify(r));}
   const insertIdem=db.prepare('INSERT OR IGNORE INTO idempotencia(fingerprint,id,time) VALUES(?,?,?)');
   for(const [k,v] of Object.entries(idem))if(v?.id)insertIdem.run(k,v.id,v.time||new Date(0).toISOString());
   if(recovery)db.prepare('INSERT OR IGNORE INTO recuperacao_senha(username,hash,expires) VALUES(?,?,?)').run(recovery.username,recovery.hash,recovery.expires);
   const insertAudit=db.prepare('INSERT OR IGNORE INTO auditoria(id,time,usuario,ip,action,detail_json,previous_hash,hash) VALUES(?,?,?,?,?,?,?,?)');
   for(const a of audits)insertAudit.run(a.id,a.time,a.user||null,a.ip||null,a.action,JSON.stringify(a.detail||{}),a.previousHash,a.hash);
   db.prepare('INSERT INTO migracoes(nome,realizado_em) VALUES(?,?)').run('json-v1',new Date().toISOString());
  });
 };
 migrateLegacy();
 return {db,transaction,getProfile,setProfile,history,getValidation,putValidation,readUsers,saveUsers,getRecovery,setRecovery,clearRecovery,getIdempotency,setIdempotency,auditLast,auditAppend,auditList,auditAll};
}
module.exports={openStore};
