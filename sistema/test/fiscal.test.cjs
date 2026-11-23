const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtemp, rm } = require('node:fs/promises');
const { once } = require('node:events');
const os = require('node:os');
const path = require('node:path');
const { before, after, test } = require('node:test');

let server, temp, origin;
const keyFor = number => '3526110000000000000055001' + String(number).padStart(9,'0') + '1000000000';
function xml(number, total) {
    return '<nfeProc><NFe><infNFe Id="NFe'+keyFor(number)+'"><ide><mod>55</mod><nNF>'+number+
        '</nNF><serie>1</serie></ide><det><prod><vProd>'+total+'</vProd></prod></det><total><ICMSTot><vProd>'+
        total+'</vProd><vNF>'+total+'</vNF></ICMSTot></total></infNFe></NFe><protNFe><infProt><cStat>100</cStat></infProt></protNFe></nfeProc>';
}
async function validate(files, report) {
    const form = new FormData();
    for (const [name, content] of files) form.append('xmls',new Blob([content]), name+'.xml');
    if (report) form.append('report', new Blob(['Documento;Valor\n'+report]),'controle.csv');
    const response = await fetch(origin+'/api/validate',{method:'POST',body:form});
    const result = await response.json();
    assert.equal(response.status,200,JSON.stringify(result));
    return result;
}
before(async () => {
    temp = await mkdtemp(path.join(os.tmpdir(),'nexfis-fiscal-'));
    server = spawn(process.execPath,['server.js'],{
        cwd:path.join(__dirname,'..'),env:{...process.env,PORT:'0',XML_VALIDATOR_DATA_DIR:temp},stdio:['ignore','pipe','inherit']
    });
    const [ready] = await once(server.stdout,'data');
    const port = /localhost:(\d+)/.exec(String(ready))[1];
    origin = 'http://127.0.0.1:'+port;
    const profile = await fetch(origin+'/api/installation/profile',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Responsável de Teste'})
    });
    assert.equal(profile.status,200);
});
after(async () => {
    if (server && server.exitCode === null && server.signalCode === null) {
        const closed = once(server,'exit');
        server.kill();
        await closed;
    }
    if (temp) await rm(temp,{recursive:true,force:true});
});
test('um centavo permanece na tolerância e dois centavos são divergentes', async () => {
    const result = await validate([['um',xml(101,10.01)],['dois',xml(102,10.02)]], '101 / 1;10,00\n102 / 1;10,00');
    assert.deepEqual(result.results.map(d=>d.status),['OK','DIVERGENTE']);
    assert.equal(result.results[1].camposRelatorio.trecho,'102 / 1;10,00');
    assert.equal(result.results[1].linhaRelatorio,3);
    const archive = await (await fetch(origin+'/api/history/'+result.id)).json();
    assert.deepEqual(archive.results[1].camposRelatorio,result.results[1].camposRelatorio);
});
test('identifica documentos ausentes nas duas direções', async () => {
    const result = await validate([['faltante',xml(201,18)]],'202 / 1;8,00');
    assert.equal(result.results[0].status,'FALTANTE');
    assert.deepEqual(result.linhasSemXml.map(row=>row.numero),['202']);
});
test('reenviar o mesmo lote entrega o mesmo resumo sem duplicar a validação', async () => {
    const files = [['reenvio', xml(203, 18)]];
    const first = await validate(files, '203 / 1;18,00');
    const reused = await validate(files, '203 / 1;18,00');
    assert.equal(reused.reused, true);
    assert.equal(reused.id, first.id);
    assert.deepEqual(reused.summary, first.summary);
    assert.deepEqual(reused.results, first.results);
});
test('documentos duplicados não são contados duas vezes e linhas repetidas ficam ambíguas', async () => {
    const document = xml(301,5);
    const result = await validate([['primeiro',document],['copia',document]],'301 / 1;5,00\n301 / 1;6,00');
    assert.equal(result.duplicates.length,1);
    assert.equal(result.results.length,1);
    assert.equal(result.results[0].status,'CONFERIR');
    assert.equal(result.results[0].valorRelatorio,null);
    assert.equal(result.summary.valorTotalRelatorio,11);
});
test('cancelamento confirmado mantém o retorno do XML separado de erros', async () => {
    const key = keyFor(401);
    const event = '<procEventoNFe><evento><infEvento><chNFe>'+key+'</chNFe><tpEvento>110111</tpEvento></infEvento></evento>'+
        '<retEvento><infEvento><chNFe>'+key+'</chNFe><tpEvento>110111</tpEvento><cStat>155</cStat></infEvento></retEvento></procEventoNFe>';
    const result = await validate([['nota',xml(401,10)],['evento',event]]);
    assert.equal(result.results[0].status,'CANCELADA');
    assert.equal(result.fiscalEvents[0].cStat,'155');
    assert.deepEqual(result.errors,[]);
});

test('revisão manual persiste no histórico e Excel fecha a composição em centavos', async () => {
    const result = await validate([['ambigua',xml(501,10)]],'501 / 1;9,50\n501 / 1;9,75');
    const doc = result.results[0];
    assert.equal(doc.status,'CONFERIR');
    assert.deepEqual(doc.linhasCandidatas.map(row=>row.linha),[2,3]);
    const endpoint = origin+'/api/history/'+result.id+'/difference';
    const post = linha=>fetch(endpoint+'/review',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({hash:doc.hash,linha,justificativa:'Conferência da linha de origem'})});
    assert.equal((await post(99)).status,400);
    assert.equal((await post(3)).status,200);
    const summary = await (await fetch(endpoint)).json();
    assert.equal(summary.reviews[doc.hash].linha,3);
    assert.ok(summary.reviews[doc.hash].data);
    assert.equal(summary.items.find(row=>row.hash===doc.hash).centavos,25);
    assert.equal(summary.items.reduce((sum,row)=>sum+row.centavos,0),summary.total);
    assert.equal(summary.total,-925);
    const workbook = await fetch(endpoint+'.xlsx');
    assert.equal(workbook.status,200);
    const zip = new (require('adm-zip'))(Buffer.from(await workbook.arrayBuffer()));
    const sheet = zip.readAsText('xl/worksheets/sheet1.xml');
    assert.match(sheet,/<v>0.25<\/v>/);
    assert.match(sheet,/<v>-9.25<\/v>/);
    assert.match(sheet,/Saldo sem atribuição segura/);
    const history = await (await fetch(origin+'/api/history/'+result.id)).json();
    assert.equal(history.results[0].status,'CONFERIR');
});

test('organiza por emitente e emissão, arquiva originais e permite classificar relatórios', async () => {
    const branchA='12345678000190', branchB='12345678000270';
    const fiscalXml=(n,cnpj,date)=>xml(n,10).replace('</ide>', '<dhEmi>'+date+'</dhEmi></ide><emit><CNPJ>'+cnpj+'</CNPJ><xNome>Mercado Teste</xNome></emit>');
    const jan=fiscalXml(601,branchA,'2027-01-31T23:30:00-04:00');
    const feb=fiscalXml(602,branchA,'2027-02-01T00:30:00-04:00');
    const other=fiscalXml(603,branchB,'2027-01-04T09:00:00-04:00');
    const report = await validate([['jan',jan],['fev',feb],['filial',other]],
        '601 / 1;10,00\n602 / 1;10,00\n603 / 1;10,00');
    const automatic = await validate([['jan',jan]],'CNPJ: '+branchA+'\n601 / 1;10,00');
    const api = path => fetch(origin+path).then(r=>r.json());
    const month = (cnpj,period)=>api('/api/empresas/'+cnpj+'/'+period);
    const list=await api('/api/empresas');
    assert.deepEqual(list.companies.filter(x=>x.name==='Mercado Teste').map(x=>x.cnpj).sort(),[branchA,branchB]);
    assert.ok(list.pending.some(x=>x.id===report.id));
    const january=await month(branchA,'2027-01');
    assert.equal(january.xmls.length,1);
    assert.equal(january.xmls[0].numero,'601');
    assert.ok(january.history.some(x=>x.id===report.id));
    assert.deepEqual(january.reports.map(x=>x.id),[automatic.id]);
    assert.equal((await month(branchB,'2027-01')).xmls[0].numero,'603');
    assert.equal((await month(branchA,'2027-02')).xmls[0].numero,'602');
    const downloaded=await fetch(origin+'/api/empresa-arquivo/xml/'+january.xmls[0].hash);
    assert.equal(await downloaded.text(),jan);
    const assign=periodos=>fetch(origin+'/api/empresas/relatorio/'+report.id,{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({periodos})});
    assert.equal((await assign([branchA+':2030-01'])).status,400);
    assert.equal((await assign([branchA+':2027-01',branchA+':2027-02'])).status,200);
    assert.ok((await month(branchA,'2027-01')).reports.some(x=>x.id===report.id));
    assert.ok((await month(branchA,'2027-02')).reports.some(x=>x.id===report.id));
    assert.ok(!(await api('/api/empresas')).pending.some(x=>x.id===report.id));
    const reportFile=await fetch(origin+'/api/empresa-arquivo/relatorio/'+report.id);
    assert.match(await reportFile.text(),/602 \/ 1;10,00/);

    const db = new (require('node:sqlite').DatabaseSync)(path.join(temp,'NEXFIS.db'));
    const legacyId='e8e2873e-9d03-493f-a94a-150134f3cb13';
    const date='2026-01-03T00:00:00Z';
    db.prepare('INSERT INTO validacoes(id,data,relatorio,resumo_json,registro_json) VALUES (?,?,?,?,?)')
        .run(legacyId,date,'antigo.pdf','{}',JSON.stringify({id:legacyId,data:date,results:[
            {cnpj:branchA,emitente:'Mercado Teste',numero:'99',serie:'1',emissao:'2025-12-01'}
        ]}));
    db.close();
    const legacy=await month(branchA,'2025-12');
    assert.equal(legacy.xmls[0].available,false);
    assert.equal(legacy.reports[0].available,false);
    assert.equal(legacy.history[0].id,legacyId);
});

test('classifica inutilização pelo XML, preserva o retorno e não soma como nota', async () => {
    const request = '<inutNFe><infInut><nNFIni>633</nNFIni><nNFFin>634</nNFFin></infInut></inutNFe>';
    const response = '<retInutNFe><infInut><cStat>102</cStat><xMotivo>Inutilização homologada</xMotivo></infInut></retInutNFe>';
    const result = await validate([['nota-inut', xml(616, 10)], ['protocolo', '<procInutNFe>'+request+response+'</procInutNFe>'], ['pedido', request]]);
    assert.equal(result.summary.total, 1);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.fiscalEvents.map(e => [e.tipo, e.cStat, e.inicio, e.fim, e.confirmado]), [
        ['inutilizacao','102','633','634',true], ['inutilizacao','','633','634',false]
    ]);
    const archived = await (await fetch(origin+'/api/history/'+result.id)).json();
    assert.deepEqual(archived.fiscalEvents, result.fiscalEvents);
});

test('reprocessa originais arquivados, preserva histórico e compara sem inflar os totais', async () => {
    const files = [['replay-competencia', xml(817, 15).replace('</ide>','<dhEmi>2026-09-10T10:00:00-04:00</dhEmi></ide><emit><CNPJ>12345678000199</CNPJ><xNome>Empresa teste</xNome></emit>')]];
    const first = await validate(files, '817 / 1;12,00');
    const stats = async () => (await fetch(origin+'/api/stats/cumulative')).json();
    const beforeStats = await stats();
    const replay = await fetch(origin+'/api/history/'+first.id+'/reprocess',{method:'POST'});
    const fresh = await replay.json();
    assert.equal(replay.status,200,JSON.stringify(fresh));
    assert.notEqual(fresh.id,first.id);
    assert.equal(fresh.comparison.id,first.id);
    assert.equal(fresh.comparison.resumo.divergentes,1);
    assert.equal(fresh.summary.divergentes,1);
    assert.equal((await fetch(origin+'/api/history/'+first.id)).status,200);
    assert.deepEqual(await stats(),beforeStats);
    const month = await (await fetch(origin+'/api/empresas/12345678000199/2026-09')).json();
    const versions = month.history.filter(item=>item.lote===first.id);
    assert.equal(versions.length,2);
    assert.equal(month.pending.filter(item=>[first.id,fresh.id].includes(item.id)).length,1);
    assert.ok(versions.every(item=>item.issues===1 && item.replayable));
});

test('limita o portal a HTTP local e recusa endereços e origens externos', async () => {
    const http = require('node:http');
    const run = headers => new Promise((resolve,reject) => {
        http.get(origin+'/api/health',{headers},response=>{
            response.resume();
            response.once('end',()=>resolve(response));
        }).once('error',reject);
    });
    const ok = await run({});
    assert.equal(ok.statusCode,200);
    assert.match(ok.headers['content-security-policy'], /script-src 'self'/);
    assert.match(ok.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal((await run({Host:new URL(origin).host.replace('127.0.0.1','localhost')})).statusCode,200);
    assert.equal((await run({Host:'127.0.0.1:1'})).statusCode,403);
    assert.equal((await run({Host:'external.invalid'})).statusCode,403);
    assert.equal((await run({Origin:'https://'+new URL(origin).host})).statusCode,403);
    assert.equal((await run({'Sec-Fetch-Site':'cross-site'})).statusCode,403);
    assert.equal((await fetch(origin+'/api/auth/status')).status,404);
});

test('backup e restauração preservam histórico, originais e identidade de auditoria', async () => {
    const cnpj='12345678000196';
    const doc=xml(918,25).replace('</ide>', '<dhEmi>2026-10-01T09:00:00-04:00</dhEmi></ide><emit><CNPJ>'+cnpj+'</CNPJ></emit>');
    const initial=await validate([['backup-doc',doc]],'918 / 1;24,00');
    const month=()=>fetch(origin+'/api/empresas/'+cnpj+'/2026-10').then(r=>r.json());
    const hash=(await month()).xmls[0].hash;
    const original=await fetch(origin+'/api/empresa-arquivo/xml/'+hash).then(r=>r.text());
    const backup=await fetch(origin+'/api/admin/backup');
    assert.equal(backup.status,200);
    const body=await backup.arrayBuffer();
    const headers={'Content-Type':'application/zip'};
    const preview=await fetch(origin+'/api/admin/restore/preview',{method:'POST',headers,body});
    assert.equal(preview.status,200);
    const {fingerprint,validations}=await preview.json();
    assert.ok(validations>0);
    const later=await validate([['depois-backup',xml(919,9)]]);
    const restore=await fetch(origin+'/api/admin/restore',{method:'POST',body,headers:{
        ...headers,'X-Nexfis-Restore':'confirmado','X-Nexfis-Backup-Hash':fingerprint
    }});
    assert.equal(restore.status,200,await restore.text());
    assert.equal((await fetch(origin+'/api/history/'+later.id)).status,404);
    assert.equal((await fetch(origin+'/api/history/'+initial.id)).status,200);
    assert.equal(await fetch(origin+'/api/empresa-arquivo/xml/'+hash).then(r=>r.text()),original);
    const events=await fetch(origin+'/api/audit?limit=20').then(r=>r.json());
    assert.ok(events.some(event=>event.action==='BACKUP_RESTORED' && event.user==='Responsável de Teste'));
});

test('cStat 150, homologação fora da conciliação e lacunas cobertas por inutilização', async () => {
    const fiscal = (n,env,status) => xml(n,10).replace('</ide>', '<tpAmb>'+env+'</tpAmb><dhEmi>2026-01-02T10:00:00-04:00</dhEmi></ide><emit><CNPJ>12345678000195</CNPJ></emit>').replace('<cStat>100</cStat>','<cStat>'+status+'</cStat>');
    const inutil = '<retInutNFe><infInut><tpAmb>1</tpAmb><cStat>102</cStat><ano>26</ano><CNPJ>12345678000195</CNPJ><mod>55</mod><serie>1</serie><nNFIni>812</nNFIni><nNFFin>812</nNFFin></infInut></retInutNFe>';
    const data = await validate([['a',fiscal(811,1,150)],['b',fiscal(814,1,100)],['teste',fiscal(813,2,100)],['inut',inutil]],'811 / 1;10,00\n813 / 1;10,00');
    assert.equal(data.results[0].situacao,'AUTORIZADA');
    assert.equal(data.results[2].situacao,'HOMOLOGAÇÃO');
    assert.equal(data.results[2].valorRelatorio,null);
    assert.equal(data.results[2].status,'CONFERIR');
    assert.ok(data.results[0].avisosFiscais.some(value=>value.includes('Chave')));
    assert.deepEqual(data.fiscalEvents.filter(e=>e.tipo==='lacuna').map(e=>[e.inicio,e.fim]),[[813,813]]);
    assert.deepEqual(data.linhasSemXml.map(row=>row.numero),['813']);
});

test('confere CNPJ, dígito da chave, campos e total em centavos', () => {
    const { fiscalWarnings } = require('../lib/fiscal-checks');
    const prefix = ['35','2601','12345678000195','55','001','000000811','1','00000000'].join('');
    const sum = [...prefix].reduce((acc,d,i)=>acc+Number(d)*(2+(42-i)%8),0);
    const key = prefix + (sum%11 < 2 ? 0 : 11-sum%11);
    const base = {key,ide:{cUF:'35',dhEmi:'2026-01-02',mod:'55',serie:'1',nNF:'811'},
        issuer:'12345678000195',protocol:{chNFe:key},total:{vProd:'100.00',vDesc:'10.00',vFrete:'3.00',vNF:'93.00'},number:value=>Number(value ?? 0)};
    assert.deepEqual(fiscalWarnings(base),[]);
    assert.ok(fiscalWarnings({...base,issuer:'11111111111111'}).some(x=>x.includes('CNPJ')));
    assert.ok(fiscalWarnings({...base,total:{...base.total,vNF:'93.02'}}).some(x=>x.includes('vNF')));
});
