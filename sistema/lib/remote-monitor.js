// Monitoramento opcional: somente métricas técnicas, com fila persistente e reenvio.
const fs=require('fs'),path=require('path'),crypto=require('crypto'),https=require('https');
function startMonitoring({dataDir,version}){
 const endpoint=String(process.env.NEXFIS_MONITOR_URL||'').trim(),token=String(process.env.NEXFIS_MONITOR_TOKEN||'').trim();
 const disabled={enabled:false,record(){},flush:async()=>{}};
 if(process.env.NEXFIS_MONITOR_CONSENT!=='yes'||!endpoint||token.length<32)return disabled;
 let url;try{url=new URL(endpoint);if(url.protocol!=='https:'||url.pathname!=='/api/ingest'||url.username||url.password||url.search||url.hash)throw Error('url');}catch{console.error('[NEXFIS] Monitoramento desativado: endereço HTTPS inválido');return disabled;}
 fs.mkdirSync(dataDir,{recursive:true});
 const idFile=path.join(dataDir,'monitor-installation-id.txt'),queueFile=path.join(dataDir,'monitor-queue.json');
 let id;try{id=fs.readFileSync(idFile,'utf8').trim();if(!/^[0-9a-f-]{36}$/.test(id))throw Error('id');}catch{id=crypto.randomUUID();fs.writeFileSync(idFile,id,{mode:0o600});}
 let queue=[];try{const loaded=JSON.parse(fs.readFileSync(queueFile,'utf8'));if(Array.isArray(loaded))queue=loaded.filter(e=>e&&/^[0-9a-f-]{36}$/.test(e.id)&&typeof e.type==='string').slice(-10000);}catch{}
 const allowed=new Set(['startup','heartbeat','validation_completed','validation_failed']);let sending=false,backoff=30000,nextAttempt=0;
 function persist(){const tmp=queueFile+'.tmp';fs.writeFileSync(tmp,JSON.stringify(queue),{mode:0o600});fs.renameSync(tmp,queueFile);}
 function record(type,metrics={}){
  if(!allowed.has(type))return;
  // Heartbeats are status hints, not an audit trail. Retain only the newest pending heartbeat.
  if(type==='heartbeat')queue=queue.filter(e=>e.type!=='heartbeat');
  const safe={};for(const k of ['xmlCount','errorCount','durationMs'])if(Number.isSafeInteger(metrics[k])&&metrics[k]>=0)safe[k]=metrics[k];
  queue.push({id:crypto.randomUUID(),type,at:new Date().toISOString(),metrics:safe});
  // Bound local storage; discard heartbeat events first, then oldest if necessary.
  while(queue.length>10000){const i=queue.findIndex(e=>e.type==='heartbeat');queue.splice(i>=0?i:0,1);}
  persist();
 }
 async function flush(){
  if(sending||!queue.length||Date.now()<nextAttempt)return;
  sending=true;const batch=queue.slice(0,30);const payload=JSON.stringify({installationId:id,version,events:batch});
  try{
   await new Promise((resolve,reject)=>{const req=https.request(url,{method:'POST',headers:{'Content-Type':'application/json','Authorization':`Bearer ${token}`,'Content-Length':Buffer.byteLength(payload)},timeout:8000},res=>{const chunks=[];res.on('data',x=>chunks.push(x));res.on('end',()=>{try{const result=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(res.statusCode===202&&result.accepted===batch.length)return resolve();}catch{}reject(Error(`HTTP ${res.statusCode}`));});});req.on('timeout',()=>req.destroy(Error('timeout')));req.on('error',reject);req.end(payload);});
   const sent=new Set(batch.map(e=>e.id));queue=queue.filter(e=>!sent.has(e.id));persist();backoff=30000;nextAttempt=0;
  }catch{nextAttempt=Date.now()+backoff;backoff=Math.min(backoff*2,300000);}finally{sending=false;}
 }
 record('startup');const timer=setInterval(()=>{record('heartbeat');flush();},30000);timer.unref();flush();
 return {enabled:true,record,flush};
}
module.exports={startMonitoring};
