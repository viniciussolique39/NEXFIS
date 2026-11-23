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
