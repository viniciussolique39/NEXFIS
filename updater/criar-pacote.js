'use strict';
// Ferramenta de publicação: execute SOMENTE em ambiente confiável com chave privada.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const [,,from,to,sourceDir,outFile]=process.argv;
if(!/^\d+\.\d+\.\d+$/.test(from||'')||!/^\d+\.\d+\.\d+$/.test(to||'')||!sourceDir||!outFile)throw Error('Uso: node criar-pacote.js 1.0.16 1.0.17 ./arquivos ./NEXFIS-v1.0.17.nexpkg');
if(!process.env.NEXFIS_SIGNING_KEY_PEM)throw Error('Configure NEXFIS_SIGNING_KEY_PEM com a chave privada Ed25519');
const privateKey=crypto.createPrivateKey(process.env.NEXFIS_SIGNING_KEY_PEM.replace(/\\n/g,'\n'));
if(privateKey.asymmetricKeyType!=='ed25519')throw Error('Chave privada deve ser Ed25519');
const source=path.resolve(sourceDir),entries={};
function walk(dir){for(const item of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,item.name);if(item.isSymbolicLink())throw Error('Links simbólicos proibidos');if(item.isDirectory())walk(p);else if(item.isFile()){const name=path.relative(source,p).replace(/\\/g,'/');if(!/^sistema\/[A-Za-z0-9._/-]+$/.test(name)||name.includes('..')||name.includes('/data/')||name.includes('/logs/')||name.includes('/node_modules/'))throw Error('Caminho proibido: '+name);entries[name]=fs.readFileSync(p)}}}
walk(source);
if(!Object.keys(entries).length)throw Error('Nenhum arquivo selecionado');
const m={from,to,files:Object.entries(entries).map(([p,b])=>({path:p,sha256:crypto.createHash('sha256').update(b).digest('hex')})),remove:[]};
const raw=Buffer.from(JSON.stringify(m));entries['manifest.json']=raw;entries['manifest.sig']=crypto.sign(null,raw,privateKey);
const crcTable=Array.from({length:256},(_,n)=>{let c=n;for(let i=0;i<8;i++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0});
function crc(b){let c=0xffffffff;for(const x of b)c=crcTable[(c^x)&255]^(c>>>8);return (c^0xffffffff)>>>0}
const parts=[],central=[];let offset=0;
for(const [name,b] of Object.entries(entries)){const n=Buffer.from(name),h=Buffer.alloc(30),c=Buffer.alloc(46),sum=crc(b);
 h.writeUInt32LE(0x04034b50,0);h.writeUInt16LE(20,4);h.writeUInt32LE(sum,14);h.writeUInt32LE(b.length,18);h.writeUInt32LE(b.length,22);h.writeUInt16LE(n.length,26);
 c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt32LE(sum,16);c.writeUInt32LE(b.length,20);c.writeUInt32LE(b.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);
 parts.push(h,n,b);central.push(c,n);offset+=h.length+n.length+b.length;
}
const directory=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(Object.keys(entries).length,8);end.writeUInt16LE(Object.keys(entries).length,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);
fs.writeFileSync(outFile,Buffer.concat([...parts,directory,end]));console.log('Pacote assinado criado:',outFile);
