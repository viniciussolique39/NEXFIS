'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib'),http=require('node:http'),https=require('node:https');
const ROOT=path.resolve(__dirname,'..');
const BASE=process.env.NEXFIS_ROOT?path.resolve(process.env.NEXFIS_ROOT):ROOT;
const PK=path.join(BASE,'updater','chave-publica.pem');
const STATUS=path.join(BASE,'updater','status.json');
const LOCK=path.join(BASE,'updater','update.lock');
const SAFE=/^sistema\/(?!.*(?:^|\/)(?:node_modules|data|logs)(?:\/|$))[A-Za-z0-9._/-]+$/;
function status(stage,message){fs.mkdirSync(path.dirname(STATUS),{recursive:true});fs.writeFileSync(STATUS,JSON.stringify({stage,message,time:new Date().toISOString()}));}
function safe(p){if(typeof p!=='string'||!SAFE.test(p)||p.includes('..')||p.includes('//')||p.includes('\\')||p.startsWith('/')||p.split('/').some(x=>['data','logs','node_modules'].includes(x)))throw Error('Caminho proibido: '+p);const dest=path.resolve(BASE,p);if(!dest.startsWith(BASE+path.sep))throw Error('Caminho fora da instalação');let x=path.dirname(dest);while(x.startsWith(BASE+path.sep)){if(fs.existsSync(x)&&fs.lstatSync(x).isSymbolicLink())throw Error('Link simbólico proibido');x=path.dirname(x);}if(fs.existsSync(dest)&&fs.lstatSync(dest).isSymbolicLink())throw Error('Link simbólico proibido');return dest;}
function unzip(buf){
 const entries=new Map();let pos=buf.length-22;while(pos>=0&&buf.readUInt32LE(pos)!==0x06054b50)pos--;if(pos<0)throw Error('ZIP inválido');
 const count=buf.readUInt16LE(pos+10);let offset=buf.readUInt32LE(pos+16);
 if(count>10000)throw Error('ZIP muito grande');
 for(let i=0;i<count;i++){
  if(buf.readUInt32LE(offset)!==0x02014b50)throw Error('Diretório ZIP inválido');
  const method=buf.readUInt16LE(offset+10),compressed=buf.readUInt32LE(offset+20),raw=buf.readUInt32LE(offset+24);
  const nl=buf.readUInt16LE(offset+28),el=buf.readUInt16LE(offset+30),cl=buf.readUInt16LE(offset+32),lo=buf.readUInt32LE(offset+42);
  const name=buf.subarray(offset+46,offset+46+nl).toString('utf8');offset+=46+nl+el+cl;
  if(!/^[a-zA-Z0-9._/-]+$/.test(name)||name.includes('..')||name.startsWith('/'))throw Error('Entrada ZIP insegura');
  if(entries.has(name))throw Error('Entrada duplicada');
  if(raw>128*1024*1024||compressed>128*1024*1024)throw Error('Arquivo ZIP muito grande');
  if(buf.readUInt32LE(lo)!==0x04034b50)throw Error('Entrada ZIP inválida');
  const start=lo+30+buf.readUInt16LE(lo+26)+buf.readUInt16LE(lo+28);
  const packed=buf.subarray(start,start+compressed);
  const data=method===0?packed:method===8?zlib.inflateRawSync(packed,{maxOutputLength:128*1024*1024}):(()=>{throw Error('Compressão não suportada')})();
  if(data.length!==raw)throw Error('Tamanho inválido');
  entries.set(name,data);
 }
 return entries;
}
function sha(b){return crypto.createHash('sha256').update(b).digest('hex');}
function manifest(entries){
 const data=entries.get('manifest.json'),sig=entries.get('manifest.sig');
 if(!data||!sig)throw Error('Manifesto ou assinatura ausente');
 if(!fs.existsSync(PK))throw Error('Chave pública de produção ausente: '+PK);
 const pub=fs.readFileSync(PK);
 const signature=/^[0-9a-f]{128}$/i.test(sig.toString('utf8').trim())?Buffer.from(sig.toString('utf8').trim(),'hex'):sig;
 if(!crypto.verify(null,data,pub,signature))throw Error('Assinatura Ed25519 inválida');
 const m=JSON.parse(data.toString('utf8'));
 if(!/^\d+\.\d+\.\d+$/.test(m.from)||!/^\d+\.\d+\.\d+$/.test(m.to)||!Array.isArray(m.files)||!Array.isArray(m.remove||[]))throw Error('Manifesto inválido');
 const seen=new Set();
 for(const f of m.files){safe(f.path);if(!/^[a-f0-9]{64}$/i.test(f.sha256)||seen.has(f.path))throw Error('Arquivo inválido ou duplicado');seen.add(f.path);const b=entries.get(f.path);if(!b||sha(b)!==f.sha256.toLowerCase())throw Error('SHA-256 incorreto: '+f.path);}
 for(const p of m.remove||[]){safe(p);if(seen.has(p))throw Error('Arquivo duplicado em remoção');seen.add(p);}
 const allowed=new Set(['manifest.json','manifest.sig',...m.files.map(x=>x.path)]);
 for(const name of entries.keys())if(!allowed.has(name))throw Error('Arquivo não autorizado no pacote: '+name);
 return m;
}
function version(){try{return JSON.parse(fs.readFileSync(path.join(BASE,'sistema','package.json'),'utf8')).version}catch{return null}}
function cmp(a,b){const aa=a.split('.').map(Number),bb=b.split('.').map(Number);for(let i=0;i<3;i++)if(aa[i]!==bb[i])return aa[i]-bb[i];return 0}
function copy(src,dst){if(!fs.existsSync(src))return;fs.mkdirSync(path.dirname(dst),{recursive:true});fs.copyFileSync(src,dst);}
async function service(op){
 if(process.env.NEXFIS_TEST_MODE==='1')return;
 if(process.platform!=='win32')throw Error('Serviço disponível somente no Windows');
 const {spawnSync}=require('node:child_process');const result=spawnSync('sc.exe',[op,'NEXFIS'],{encoding:'utf8',windowsHide:true});
 if(result.status!==0&&!(op==='stop'&&/not been started|não foi iniciado/i.test(result.stdout+result.stderr)))throw Error('Falha no serviço: '+(result.stdout+result.stderr));
 if(op==='stop')await new Promise(r=>setTimeout(r,2000));
}
async function apply(file){
 const fd=fs.openSync(LOCK,'wx');let stopped=false,backup=null,touched=[],existed=new Set();
 try{
  status('verify','Verificando assinatura digital e arquivos');
  const entries=unzip(fs.readFileSync(file)),m=manifest(entries),current=version();
  if(current!==m.from||cmp(m.to,m.from)<=0)throw Error('Versão incompatível ou atualização não progressiva');
  touched=[...new Set([...m.files.map(x=>x.path),...(m.remove||[])])];
  await service('stop');stopped=true;status('stop','Serviço interrompido');
  backup=path.join(BASE,'backups','updater-'+Date.now());
  for(const p of touched){const dest=safe(p);if(fs.existsSync(dest)){existed.add(p);copy(dest,path.join(backup,p));}}
  status('backup','Backup concluído');
  for(const f of m.files){const dest=safe(f.path);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,entries.get(f.path));}
  for(const p of m.remove||[]){const dest=safe(p);if(fs.existsSync(dest))fs.unlinkSync(dest);}
  status('apply','Arquivos atualizados');
  for(const f of m.files)if(sha(fs.readFileSync(safe(f.path)))!==f.sha256.toLowerCase())throw Error('Integridade pós-instalação falhou');
  if(process.env.NEXFIS_TEST_FAIL==='1')throw Error('Falha simulada para testar rollback');
  await service('start');stopped=false;
  if(process.env.NEXFIS_TEST_MODE!=='1'){
   let ok=false;for(let i=0;i<20;i++){try{const res=await fetch('http://127.0.0.1:4100/api/health',{signal:AbortSignal.timeout(2500)});if(res.ok){ok=true;break}}catch{}await new Promise(r=>setTimeout(r,1000));}
   if(!ok)throw Error('Serviço não respondeu ao health check');
  }
  status('success','Atualização concluída e serviço validado');
  return {ok:true,from:m.from,to:m.to,backup};
 }catch(e){
  if(backup){
   status('rollback','Falha detectada: restaurando backup');
   if(!stopped){try{await service('stop');stopped=true}catch{}}
   for(const p of touched){const dest=safe(p);if(existed.has(p))copy(path.join(backup,p),dest);else if(fs.existsSync(dest))fs.unlinkSync(dest);}
   try{await service('start');stopped=false}catch{}
   status('rolled_back','Rollback executado: '+e.message);
  }else status('error',e.message);
  throw e;
 }finally{fs.closeSync(fd);fs.unlinkSync(LOCK)}
}
function get(url,limit=5){return new Promise((resolve,reject)=>{if(limit<0)return reject(Error('Redirecionamentos excessivos'));const u=new URL(url);if(u.protocol!=='https:'||!['api.github.com','github.com','release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(u.hostname))return reject(Error('Origem de download não autorizada'));https.get(u,{headers:{'User-Agent':'NEXFIS-Updater','Accept':'application/vnd.github+json'}},res=>{if([301,302,303,307,308].includes(res.statusCode)){res.resume();return get(res.headers.location,limit-1).then(resolve,reject)}if(res.statusCode!==200){res.resume();return reject(Error('GitHub HTTP '+res.statusCode))}const chunks=[];let total=0;res.on('data',b=>{total+=b.length;if(total>256*1024*1024){res.destroy(Error('Download acima do limite'));return}chunks.push(b)});res.on('end',()=>resolve(Buffer.concat(chunks)));res.on('error',reject)}).on('error',reject)})}
async function discover(){
 const releases=JSON.parse((await get('https://api.github.com/repos/viniciussolique39/NEXFIS/releases/latest')).toString('utf8'));
 const asset=(releases.assets||[]).find(a=>a.name.endsWith('.nexpkg'));
 if(!asset)throw Error('Nenhum pacote .nexpkg publicado na última Release');
 const current=version(),target=releases.tag_name.replace(/^v/,'');
 if(!/^\d+\.\d+\.\d+$/.test(target))throw Error('Versão da Release inválida');
 return {available:!!current&&cmp(target,current)>0,current,target,url:asset.browser_download_url,size:asset.size,name:asset.name};
}
async function main(){
 const args=process.argv.slice(2);
 if(args[0]==='--buscar'){console.log(JSON.stringify(await discover()));return}
 if(args[0]==='--baixar'){const d=await discover();if(!d.available)throw Error('Nenhuma versão mais recente disponível');status('download','Baixando pacote do GitHub');const b=await get(d.url);const entries=unzip(b),m=manifest(entries);if(m.from!==d.current||m.to!==d.target)throw Error('Versões do pacote incompatíveis');const folder=path.join(BASE,'updater','downloads');fs.mkdirSync(folder,{recursive:true});const file=path.join(folder,'NEXFIS-'+d.target+'.nexpkg');fs.writeFileSync(file,b);status('download','Download verificado');console.log(JSON.stringify({file,from:m.from,to:m.to}));return}
 const file=args[0];if(!file||!fs.existsSync(file))throw Error('Informe um pacote .nexpkg válido');
 if(args.includes('--verificar')){const m=manifest(unzip(fs.readFileSync(file)));console.log(JSON.stringify(m));return}
 if(args.includes('--aplicar')){console.log(JSON.stringify(await apply(file)));return}
 throw Error('Uso: --buscar | --baixar | <arquivo> --verificar | <arquivo> --aplicar');
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1});
module.exports={unzip,manifest,apply,discover,safe,version,cmp};
