'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'nexfis-updater-'));
process.env.NEXFIS_ROOT=tmp;process.env.NEXFIS_TEST_MODE='1';
const core=require('./updater');
const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
fs.mkdirSync(path.join(tmp,'updater'),{recursive:true});
fs.mkdirSync(path.join(tmp,'sistema'),{recursive:true});
fs.writeFileSync(path.join(tmp,'updater','chave-publica.pem'),publicKey.export({type:'spki',format:'pem'}));
function setup(){fs.writeFileSync(path.join(tmp,'sistema','package.json'),JSON.stringify({version:'1.0.16'}));fs.writeFileSync(path.join(tmp,'sistema','app.txt'),'antes');}
function zip(items){
 const locals=[],centers=[];let offset=0;for(const [name,data] of Object.entries(items)){
  const n=Buffer.from(name),raw=Buffer.from(data),compressed=zlib.deflateRawSync(raw),local=Buffer.alloc(30),central=Buffer.alloc(46);
  local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(8,8);local.writeUInt32LE(compressed.length,18);local.writeUInt32LE(raw.length,22);local.writeUInt16LE(n.length,26);
  central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(8,10);central.writeUInt32LE(compressed.length,20);central.writeUInt32LE(raw.length,24);central.writeUInt16LE(n.length,28);central.writeUInt32LE(offset,42);
  locals.push(local,n,compressed);centers.push(central,n);offset+=local.length+n.length+compressed.length;
 }
 const directory=Buffer.concat(centers),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(centers.length/2,8);end.writeUInt16LE(centers.length/2,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...locals,directory,end]);
}
function pkg(){
 const payload={'sistema/app.txt':Buffer.from('depois'),'sistema/package.json':Buffer.from(JSON.stringify({version:'1.0.17'}))};
 const m={from:'1.0.16',to:'1.0.17',files:Object.entries(payload).map(([p,b])=>({path:p,sha256:crypto.createHash('sha256').update(b).digest('hex')})),remove:[]};
 const manifest=Buffer.from(JSON.stringify(m));const sig=crypto.sign(null,manifest,privateKey);
 const file=path.join(tmp,'demo.nexpkg');fs.writeFileSync(file,zip({...payload,'manifest.json':manifest,'manifest.sig':sig}));return file;
}
test('assinatura Ed25519 e SHA-256 válidos',()=>{setup();const entries=core.unzip(fs.readFileSync(pkg()));assert.equal(core.manifest(entries).to,'1.0.17')});
test('bloqueia alteração em dados e path traversal',()=>{assert.throws(()=>core.safe('sistema/data/NEXFIS.db'));assert.throws(()=>core.safe('../outro'));assert.throws(()=>core.safe('sistema/../../etc/passwd'))});
test('bloqueia pacote adulterado',()=>{const entries=core.unzip(fs.readFileSync(pkg()));entries.set('sistema/app.txt',Buffer.from('adulterado'));assert.throws(()=>core.manifest(entries))});
test('atualização real em sandbox Linux',async()=>{setup();const r=await core.apply(pkg());assert.equal(r.ok,true);assert.equal(core.version(),'1.0.17');assert.equal(fs.readFileSync(path.join(tmp,'sistema','app.txt'),'utf8'),'depois')});
test('rollback restaura arquivos após falha simulada',async()=>{setup();process.env.NEXFIS_TEST_FAIL='1';await assert.rejects(()=>core.apply(pkg()),/Falha simulada/);delete process.env.NEXFIS_TEST_FAIL;assert.equal(core.version(),'1.0.16');assert.equal(fs.readFileSync(path.join(tmp,'sistema','app.txt'),'utf8'),'antes')});
