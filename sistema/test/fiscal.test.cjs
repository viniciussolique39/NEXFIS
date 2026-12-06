const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtemp, rm } = require('node:fs/promises');
const { once } = require('node:events');
const os = require('node:os');
const path = require('node:path');
const { before, after, test } = require('node:test');

let server, temp, origin, adminCookie;
const ADMIN_PASSWORD = 'senha-segura-123';
const rawFetch = globalThis.fetch;
const sessionCookie = response => /nexfis_sessao=[^;]+/.exec(response.headers.get('set-cookie') || '')?.[0];
// fetch com a sessão do administrador, a menos que a chamada informe outro cookie.
globalThis.fetch = (url, options = {}) =>
    rawFetch(url, {
        ...options,
        headers: { ...(adminCookie ? { cookie: adminCookie } : {}), ...options.headers },
    });
// Chave com dígito verificador correto (módulo 11), como numa nota real.
const keyFor = number => {
    const base = '3526110000000000000055001' + String(number).padStart(9, '0') + '100000000';
    const sum = [...base].reduce((acc, d, i) => acc + Number(d) * (2 + ((42 - i) % 8)), 0);
    return base + (sum % 11 < 2 ? 0 : 11 - (sum % 11));
};
function xml(number, total) {
    return (
        '<nfeProc><NFe><infNFe Id="NFe' +
        keyFor(number) +
        '"><ide><mod>55</mod><nNF>' +
        number +
        '</nNF><serie>1</serie></ide><det><prod><vProd>' +
        total +
        '</vProd></prod></det><total><ICMSTot><vProd>' +
        total +
        '</vProd><vNF>' +
        total +
        '</vNF></ICMSTot></total></infNFe></NFe><protNFe><infProt><cStat>100</cStat></infProt></protNFe></nfeProc>'
    );
}
async function validate(files, report) {
    const form = new FormData();
    for (const [name, content] of files) form.append('xmls', new Blob([content]), name + '.xml');
    if (report) form.append('report', new Blob(['Documento;Valor\n' + report]), 'controle.csv');
    const response = await fetch(origin + '/api/validate', { method: 'POST', body: form });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
}
let appDir;
before(async () => {
    temp = await mkdtemp(path.join(os.tmpdir(), 'nexfis-fiscal-'));
    appDir = await mkdtemp(path.join(os.tmpdir(), 'nexfis-app-'));
    server = spawn(process.execPath, ['server.js'], {
        cwd: path.join(__dirname, '..'),
        env: {
            ...process.env,
            PORT: '0',
            TZ: 'America/Cuiaba',
            XML_VALIDATOR_DATA_DIR: temp,
            NEXFIS_APP_DIR: appDir,
        },
        stdio: ['ignore', 'pipe', 'inherit'],
    });
    const [ready] = await once(server.stdout, 'data');
    const port = /localhost:(\d+)/.exec(String(ready))[1];
    origin = 'http://127.0.0.1:' + port;
    // Primeiro acesso: cria o administrador; os testes usam essa sessão por padrão.
    const setup = await rawFetch(origin + '/api/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nome: 'Responsável de Teste', usuario: 'admin', senha: ADMIN_PASSWORD }),
    });
    assert.equal(setup.status, 200, await setup.clone().text());
    adminCookie = sessionCookie(setup);
});
after(async () => {
    if (server && server.exitCode === null && server.signalCode === null) {
        const closed = once(server, 'exit');
        server.kill();
        await closed;
    }
    if (temp) await rm(temp, { recursive: true, force: true });
});
test('um centavo permanece na tolerância e dois centavos são divergentes', async () => {
    const result = await validate(
        [
            ['um', xml(101, 10.01)],
            ['dois', xml(102, 10.02)],
        ],
        '101 / 1;10,00\n102 / 1;10,00'
    );
    assert.deepEqual(
        result.results.map(d => d.status),
        ['OK', 'DIVERGENTE']
    );
    assert.equal(result.results[1].camposRelatorio.trecho, '102 / 1;10,00');
    assert.equal(result.results[1].linhaRelatorio, 3);
    const archive = await (await fetch(origin + '/api/history/' + result.id)).json();
    assert.deepEqual(archive.results[1].camposRelatorio, result.results[1].camposRelatorio);
});
test('identifica documentos ausentes nas duas direções', async () => {
    const result = await validate([['faltante', xml(201, 18)]], '202 / 1;8,00');
    assert.equal(result.results[0].status, 'FALTANTE');
    assert.deepEqual(
        result.linhasSemXml.map(row => row.numero),
        ['202']
    );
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
    const document = xml(301, 5);
    const result = await validate(
        [
            ['primeiro', document],
            ['copia', document],
        ],
        '301 / 1;5,00\n301 / 1;6,00'
    );
    assert.equal(result.duplicates.length, 1);
    assert.equal(result.results.length, 1);
    assert.equal(result.results[0].status, 'CONFERIR');
    assert.equal(result.results[0].valorRelatorio, null);
    assert.equal(result.summary.valorTotalRelatorio, 11);
});
test('cancelamento confirmado mantém o retorno do XML separado de erros', async () => {
    const key = keyFor(401);
    const event =
        '<procEventoNFe><evento><infEvento><chNFe>' +
        key +
        '</chNFe><tpEvento>110111</tpEvento></infEvento></evento>' +
        '<retEvento><infEvento><chNFe>' +
        key +
        '</chNFe><tpEvento>110111</tpEvento><cStat>155</cStat></infEvento></retEvento></procEventoNFe>';
    const result = await validate([
        ['nota', xml(401, 10)],
        ['evento', event],
    ]);
    assert.equal(result.results[0].status, 'CANCELADA');
    assert.equal(result.fiscalEvents[0].cStat, '155');
    assert.deepEqual(result.errors, []);
});

test('revisão manual persiste no histórico e Excel fecha a composição em centavos', async () => {
    const result = await validate([['ambigua', xml(501, 10)]], '501 / 1;9,50\n501 / 1;9,75');
    const doc = result.results[0];
    assert.equal(doc.status, 'CONFERIR');
    assert.deepEqual(
        doc.linhasCandidatas.map(row => row.linha),
        [2, 3]
    );
    const endpoint = origin + '/api/history/' + result.id + '/difference';
    const post = linha =>
        fetch(endpoint + '/review', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ hash: doc.hash, linha, justificativa: 'Conferência da linha de origem' }),
        });
    assert.equal((await post(99)).status, 400);
    assert.equal((await post(3)).status, 200);
    const summary = await (await fetch(endpoint)).json();
    assert.equal(summary.reviews[doc.hash].linha, 3);
    assert.ok(summary.reviews[doc.hash].data);
    assert.equal(summary.items.find(row => row.hash === doc.hash).centavos, 25);
    assert.equal(
        summary.items.reduce((sum, row) => sum + row.centavos, 0),
        summary.total
    );
    assert.equal(summary.total, -925);
    const workbook = await fetch(endpoint + '.xlsx');
    assert.equal(workbook.status, 200);
    const zip = new (require('adm-zip'))(Buffer.from(await workbook.arrayBuffer()));
    const sheet = zip.readAsText('xl/worksheets/sheet1.xml');
    assert.match(sheet, /<v>0.25<\/v>/);
    assert.match(sheet, /<v>-9.25<\/v>/);
    assert.match(sheet, /Saldo sem atribuição segura/);
    const history = await (await fetch(origin + '/api/history/' + result.id)).json();
    assert.equal(history.results[0].status, 'CONFERIR');
});

test('organiza por emitente e emissão, arquiva originais e permite classificar relatórios', async () => {
    const branchA = '12345678000190',
        branchB = '12345678000270';
    const fiscalXml = (n, cnpj, date) =>
        xml(n, 10).replace(
            '</ide>',
            '<dhEmi>' +
                date +
                '</dhEmi></ide><emit><CNPJ>' +
                cnpj +
                '</CNPJ><xNome>Mercado Teste</xNome></emit>'
        );
    const jan = fiscalXml(601, branchA, '2027-01-31T23:30:00-04:00');
    const feb = fiscalXml(602, branchA, '2027-02-01T00:30:00-04:00');
    const other = fiscalXml(603, branchB, '2027-01-04T09:00:00-04:00');
    const report = await validate(
        [
            ['jan', jan],
            ['fev', feb],
            ['filial', other],
        ],
        '601 / 1;10,00\n602 / 1;10,00\n603 / 1;10,00'
    );
    const automatic = await validate([['jan', jan]], 'CNPJ: ' + branchA + '\n601 / 1;10,00');
    const api = path => fetch(origin + path).then(r => r.json());
    const month = (cnpj, period) => api('/api/empresas/' + cnpj + '/' + period);
    const list = await api('/api/empresas');
    assert.deepEqual(
        list.companies
            .filter(x => x.name === 'Mercado Teste')
            .map(x => x.cnpj)
            .sort(),
        [branchA, branchB]
    );
    assert.ok(list.pending.some(x => x.id === report.id));
    const january = await month(branchA, '2027-01');
    assert.equal(january.xmls.length, 1);
    assert.equal(january.xmls[0].numero, '601');
    assert.ok(january.history.some(x => x.id === report.id));
    assert.deepEqual(
        january.reports.map(x => x.id),
        [automatic.id]
    );
    assert.equal((await month(branchB, '2027-01')).xmls[0].numero, '603');
    assert.equal((await month(branchA, '2027-02')).xmls[0].numero, '602');
    const downloaded = await fetch(origin + '/api/empresa-arquivo/xml/' + january.xmls[0].hash);
    assert.equal(await downloaded.text(), jan);
    const assign = periodos =>
        fetch(origin + '/api/empresas/relatorio/' + report.id, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ periodos }),
        });
    assert.equal((await assign([branchA + ':2030-01'])).status, 400);
    assert.equal((await assign([branchA + ':2027-01', branchA + ':2027-02'])).status, 200);
    assert.ok((await month(branchA, '2027-01')).reports.some(x => x.id === report.id));
    assert.ok((await month(branchA, '2027-02')).reports.some(x => x.id === report.id));
    assert.ok(!(await api('/api/empresas')).pending.some(x => x.id === report.id));
    const reportFile = await fetch(origin + '/api/empresa-arquivo/relatorio/' + report.id);
    assert.match(await reportFile.text(), /602 \/ 1;10,00/);

    const db = new (require('node:sqlite').DatabaseSync)(path.join(temp, 'NEXFIS.db'));
    const legacyId = 'e8e2873e-9d03-493f-a94a-150134f3cb13';
    const date = '2026-01-03T00:00:00Z';
    db.prepare('INSERT INTO validacoes(id,data,relatorio,resumo_json,registro_json) VALUES (?,?,?,?,?)').run(
        legacyId,
        date,
        'antigo.pdf',
        '{}',
        JSON.stringify({
            id: legacyId,
            data: date,
            results: [
                { cnpj: branchA, emitente: 'Mercado Teste', numero: '99', serie: '1', emissao: '2025-12-01' },
            ],
        })
    );
    db.close();
    const legacy = await month(branchA, '2025-12');
    assert.equal(legacy.xmls[0].available, false);
    assert.equal(legacy.reports[0].available, false);
    assert.equal(legacy.history[0].id, legacyId);
});

test('classifica inutilização pelo XML, preserva o retorno e não soma como nota', async () => {
    const request = '<inutNFe><infInut><nNFIni>633</nNFIni><nNFFin>634</nNFFin></infInut></inutNFe>';
    const response =
        '<retInutNFe><infInut><cStat>102</cStat><xMotivo>Inutilização homologada</xMotivo></infInut></retInutNFe>';
    const result = await validate([
        ['nota-inut', xml(616, 10)],
        ['protocolo', '<procInutNFe>' + request + response + '</procInutNFe>'],
        ['pedido', request],
    ]);
    assert.equal(result.summary.total, 1);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(
        result.fiscalEvents.map(e => [e.tipo, e.cStat, e.inicio, e.fim, e.confirmado]),
        [
            ['inutilizacao', '102', '633', '634', true],
            ['inutilizacao', '', '633', '634', false],
        ]
    );
    const archived = await (await fetch(origin + '/api/history/' + result.id)).json();
    assert.deepEqual(archived.fiscalEvents, result.fiscalEvents);
});

test('reprocessa originais arquivados, preserva histórico e compara sem inflar os totais', async () => {
    const files = [
        [
            'replay-competencia',
            xml(817, 15).replace(
                '</ide>',
                '<dhEmi>2026-09-10T10:00:00-04:00</dhEmi></ide><emit><CNPJ>12345678000199</CNPJ><xNome>Empresa teste</xNome></emit>'
            ),
        ],
    ];
    const first = await validate(files, '817 / 1;12,00');
    const stats = async () => (await fetch(origin + '/api/stats/cumulative')).json();
    const beforeStats = await stats();
    const replay = await fetch(origin + '/api/history/' + first.id + '/reprocess', { method: 'POST' });
    const fresh = await replay.json();
    assert.equal(replay.status, 200, JSON.stringify(fresh));
    assert.notEqual(fresh.id, first.id);
    assert.equal(fresh.comparison.id, first.id);
    assert.equal(fresh.comparison.resumo.divergentes, 1);
    assert.equal(fresh.summary.divergentes, 1);
    assert.equal((await fetch(origin + '/api/history/' + first.id)).status, 200);
    // Reprocessar não soma o lote de novo; só a data da última validação muda.
    const withoutDate = ({ ultimaValidacao, ...totals }) => totals;
    assert.deepEqual(withoutDate(await stats()), withoutDate(beforeStats));
    const month = await (await fetch(origin + '/api/empresas/12345678000199/2026-09')).json();
    const versions = month.history.filter(item => item.lote === first.id);
    assert.equal(versions.length, 2);
    assert.equal(month.pending.filter(item => [first.id, fresh.id].includes(item.id)).length, 1);
    assert.ok(versions.every(item => item.issues === 1 && item.replayable));
});

test('limita o portal a HTTP local e recusa endereços e origens externos', async () => {
    const http = require('node:http');
    const run = headers =>
        new Promise((resolve, reject) => {
            http.get(origin + '/api/health', { headers }, response => {
                response.resume();
                response.once('end', () => resolve(response));
            }).once('error', reject);
        });
    const ok = await run({});
    assert.equal(ok.statusCode, 200);
    assert.match(ok.headers['content-security-policy'], /script-src 'self'/);
    assert.match(ok.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal(ok.headers['x-frame-options'], 'DENY');
    assert.equal(ok.headers['referrer-policy'], 'no-referrer');
    assert.equal(ok.headers['x-powered-by'], undefined);
    assert.equal(
        (await run({ Host: new URL(origin).host.replace('127.0.0.1', 'localhost') })).statusCode,
        200
    );
    assert.equal((await run({ Host: '127.0.0.1:1' })).statusCode, 403);
    assert.equal((await run({ Host: 'external.invalid' })).statusCode, 403);
    assert.equal((await run({ Origin: 'https://' + new URL(origin).host })).statusCode, 403);
    assert.equal((await run({ 'Sec-Fetch-Site': 'cross-site' })).statusCode, 403);
    assert.equal((await fetch(origin + '/api/auth/status')).status, 200);
});

test('backup e restauração preservam histórico, originais e identidade de auditoria', async () => {
    const cnpj = '12345678000196';
    const doc = xml(918, 25).replace(
        '</ide>',
        '<dhEmi>2026-10-01T09:00:00-04:00</dhEmi></ide><emit><CNPJ>' + cnpj + '</CNPJ></emit>'
    );
    const initial = await validate([['backup-doc', doc]], '918 / 1;24,00');
    const month = () => fetch(origin + '/api/empresas/' + cnpj + '/2026-10').then(r => r.json());
    const hash = (await month()).xmls[0].hash;
    const original = await fetch(origin + '/api/empresa-arquivo/xml/' + hash).then(r => r.text());
    const backup = await fetch(origin + '/api/admin/backup');
    assert.equal(backup.status, 200);
    const body = await backup.arrayBuffer();
    const headers = { 'Content-Type': 'application/zip' };
    const preview = await fetch(origin + '/api/admin/restore/preview', { method: 'POST', headers, body });
    assert.equal(preview.status, 200);
    const { fingerprint, validations } = await preview.json();
    assert.ok(validations > 0);
    const later = await validate([['depois-backup', xml(919, 9)]]);
    const restore = await fetch(origin + '/api/admin/restore', {
        method: 'POST',
        body,
        headers: {
            ...headers,
            'X-Nexfis-Restore': 'confirmado',
            'X-Nexfis-Backup-Hash': fingerprint,
        },
    });
    assert.equal(restore.status, 200, await restore.text());
    assert.equal((await fetch(origin + '/api/history/' + later.id)).status, 404);
    assert.equal((await fetch(origin + '/api/history/' + initial.id)).status, 200);
    assert.equal(await fetch(origin + '/api/empresa-arquivo/xml/' + hash).then(r => r.text()), original);
    const events = await fetch(origin + '/api/audit?limit=20').then(r => r.json());
    assert.ok(
        events.some(event => event.action === 'BACKUP_RESTORED' && event.user === 'Responsável de Teste')
    );
});

test('cStat 150, homologação fora da conciliação e lacunas cobertas por inutilização', async () => {
    const fiscal = (n, env, status) =>
        xml(n, 10)
            .replace(
                '</ide>',
                '<tpAmb>' +
                    env +
                    '</tpAmb><dhEmi>2026-01-02T10:00:00-04:00</dhEmi></ide><emit><CNPJ>12345678000195</CNPJ></emit>'
            )
            .replace('<cStat>100</cStat>', '<cStat>' + status + '</cStat>');
    const inutil =
        '<retInutNFe><infInut><tpAmb>1</tpAmb><cStat>102</cStat><ano>26</ano><CNPJ>12345678000195</CNPJ><mod>55</mod><serie>1</serie><nNFIni>812</nNFIni><nNFFin>812</nNFFin></infInut></retInutNFe>';
    const data = await validate(
        [
            ['a', fiscal(811, 1, 150)],
            ['b', fiscal(814, 1, 100)],
            ['teste', fiscal(813, 2, 100)],
            ['inut', inutil],
        ],
        '811 / 1;10,00\n813 / 1;10,00'
    );
    assert.equal(data.results[0].situacao, 'AUTORIZADA');
    assert.equal(data.results[2].situacao, 'HOMOLOGAÇÃO');
    assert.equal(data.results[2].valorRelatorio, null);
    assert.equal(data.results[2].status, 'CONFERIR');
    assert.ok(data.results[0].avisosFiscais.some(value => value.includes('Chave')));
    assert.deepEqual(
        data.fiscalEvents.filter(e => e.tipo === 'lacuna').map(e => [e.inicio, e.fim]),
        [[813, 813]]
    );
    assert.deepEqual(
        data.linhasSemXml.map(row => row.numero),
        ['813']
    );
});

test('confere CNPJ, dígito da chave, campos e total em centavos', () => {
    const { fiscalWarnings } = require('../lib/fiscal-checks');
    const prefix = ['35', '2601', '12345678000195', '55', '001', '000000811', '1', '00000000'].join('');
    const sum = [...prefix].reduce((acc, d, i) => acc + Number(d) * (2 + ((42 - i) % 8)), 0);
    const key = prefix + (sum % 11 < 2 ? 0 : 11 - (sum % 11));
    const base = {
        key,
        ide: { cUF: '35', dhEmi: '2026-01-02', mod: '55', serie: '1', nNF: '811' },
        issuer: '12345678000195',
        protocol: { chNFe: key },
        total: { vProd: '100.00', vDesc: '10.00', vFrete: '3.00', vNF: '93.00' },
        number: value => Number(value ?? 0),
    };
    assert.deepEqual(fiscalWarnings(base), []);
    assert.ok(fiscalWarnings({ ...base, issuer: '11111111111111' }).some(x => x.includes('CNPJ')));
    assert.ok(
        fiscalWarnings({ ...base, total: { ...base.total, vNF: '93.02' } }).some(x => x.includes('vNF'))
    );
});

test('arquivo acima do limite recebe mensagem clara em vez de falha interna', async () => {
    const form = new FormData();
    form.append('xmls', new Blob([Buffer.alloc(151 * 1024 * 1024, 65)]), 'grande.zip');
    const response = await fetch(origin + '/api/validate', { method: 'POST', body: form });
    const body = await response.json();
    assert.equal(response.status, 413);
    assert.equal(body.code, 'LIMIT_FILE_SIZE');
    assert.match(body.error, /excede 150 MB/);
});

test('cStat 151 é cancelada e 303 é denegada', () => {
    const { parseXml } = require('../lib/fiscal-parsers');
    const withStatus = code =>
        Buffer.from(xml(901, 10).replace('<cStat>100</cStat>', '<cStat>' + code + '</cStat>'));
    assert.equal(parseXml(withStatus('151'), 'a.xml').situacao, 'CANCELADA');
    assert.equal(parseXml(withStatus('303'), 'b.xml').situacao, 'DENEGADA');
    assert.equal(parseXml(withStatus('100'), 'c.xml').situacao, 'AUTORIZADA');
});

test('PDF de validação inexistente responde 404 em vez de falha interna', async () => {
    const response = await fetch(origin + '/api/history/00000000-0000-4000-8000-000000000000/report.pdf');
    assert.equal(response.status, 404);
});

test('pesquisa por data usa o fuso horário local do computador', async () => {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(temp, 'NEXFIS.db'));
    const id = '11111111-2222-4333-8444-555555555555';
    // 23:30 em Cuiabá (UTC-4) no dia 09/01 é 00:30 do dia 10/01 em São Paulo.
    const record = {
        id,
        data: '2026-01-10T03:30:00.000Z',
        relatorio: 'fuso-local.csv',
        resumo: { total: 0 },
    };
    db.prepare(
        'INSERT INTO validacoes(id,data,usuario,relatorio,resumo_json,registro_json) VALUES(?,?,?,?,?,?)'
    ).run(id, record.data, 'Teste', record.relatorio, JSON.stringify(record.resumo), JSON.stringify(record));
    db.close();
    const search = async date =>
        (await (await fetch(origin + '/api/search/history?q=fuso-local&date=' + date)).json()).total;
    assert.equal(await search('09/01/2026'), 1);
    assert.equal(await search('10/01/2026'), 0);
});

test('porta ocupada mostra a mensagem certa em vez de quebrar', async () => {
    const port = new URL(origin).port;
    const second = spawn(process.execPath, ['server.js'], {
        cwd: path.join(__dirname, '..'),
        env: { ...process.env, PORT: port, XML_VALIDATOR_DATA_DIR: temp },
        stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    second.stderr.on('data', chunk => (stderr += chunk));
    const timer = setTimeout(() => second.kill(), 5000);
    await once(second, 'exit');
    clearTimeout(timer);
    assert.match(stderr, /já está ocupada/);
    assert.doesNotMatch(stderr, /TypeError/);
});

test('relatório em PDF é lido por colunas e conciliado', async () => {
    const PDFDocument = require('pdfkit');
    const pdfBuffer = await new Promise(resolve => {
        const doc = new PDFDocument();
        const chunks = [];
        doc.on('data', c => chunks.push(c));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.text('Relatório de vendas', 50, 50);
        doc.text('951 / 1', 50, 100);
        doc.text('12,34', 300, 100);
        doc.text('952 / 1', 50, 130);
        doc.text('56,78', 300, 130);
        doc.end();
    });
    const form = new FormData();
    form.append('xmls', new Blob([xml(951, 12.34)]), 'pdf951.xml');
    form.append('xmls', new Blob([xml(952, 56.78)]), 'pdf952.xml');
    form.append('report', new Blob([pdfBuffer]), 'relatorio.pdf');
    const response = await fetch(origin + '/api/validate', { method: 'POST', body: form });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    assert.equal(result.reportProcessed, true, result.reportWarning);
    assert.deepEqual(
        result.results.map(d => d.status),
        ['OK', 'OK']
    );
});

test('PDF corrompido gera aviso sem derrubar a validação', async () => {
    const form = new FormData();
    form.append('xmls', new Blob([xml(953, 1)]), 'pdf953.xml');
    form.append('report', new Blob(['%PDF-1.7 isto não é um pdf']), 'quebrado.pdf');
    const response = await fetch(origin + '/api/validate', { method: 'POST', body: form });
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.reportProcessed, false);
    assert.match(result.reportWarning, /NÃO foi comparado/);
});

// ---------------------------------------------------------------- login e permissões
const json = (url, method, body, cookie) =>
    rawFetch(origin + url, {
        method,
        headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
        body: body && JSON.stringify(body),
    });
async function login(usuario, senha) {
    const response = await json('/api/auth/login', 'POST', { usuario, senha });
    return { status: response.status, cookie: sessionCookie(response) };
}
async function createUser(usuario, perfil, senha = 'outra-senha-456') {
    const response = await fetch(origin + '/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nome: 'Pessoa ' + usuario, usuario, perfil, senha }),
    });
    assert.equal(response.status, 201, await response.clone().text());
    return (await login(usuario, senha)).cookie;
}

test('sem login, dados fiscais e validações são recusados', async () => {
    for (const url of [
        '/api/history',
        '/api/audit',
        '/api/empresas',
        '/api/stats/cumulative',
        '/api/admin/backup',
    ])
        assert.equal((await rawFetch(origin + url)).status, 401, url);
    const form = new FormData();
    form.append('xmls', new Blob([xml(960, 1)]), 'sem-login.xml');
    assert.equal((await rawFetch(origin + '/api/validate', { method: 'POST', body: form })).status, 401);
    const status = await (await rawFetch(origin + '/api/auth/status')).json();
    assert.equal(status.configurado, true);
    assert.equal(status.usuario, null);
});

test('primeiro acesso não pode ser refeito para criar outro administrador', async () => {
    const response = await json('/api/auth/setup', 'POST', {
        nome: 'Invasor Teste',
        usuario: 'invasor',
        senha: 'senha-invasor-1',
    });
    assert.equal(response.status, 409);
    assert.equal((await login('invasor', 'senha-invasor-1')).status, 401);
});

test('senha errada repetida bloqueia a conta por alguns minutos', async () => {
    await createUser('bloqueio', 'operador', 'senha-correta-1');
    for (let i = 0; i < 5; i++) assert.equal((await login('bloqueio', 'senha-errada-' + i)).status, 401);
    assert.equal((await login('bloqueio', 'senha-correta-1')).status, 429);
    // o administrador continua entrando normalmente
    assert.equal((await login('admin', ADMIN_PASSWORD)).status, 200);
});

test('auditor consulta, mas não valida, não vincula nem baixa backup', async () => {
    const cookie = await createUser('auditora', 'auditor');
    assert.equal((await rawFetch(origin + '/api/history', { headers: { cookie } })).status, 200);
    const form = new FormData();
    form.append('xmls', new Blob([xml(961, 1)]), 'auditor.xml');
    assert.equal(
        (await rawFetch(origin + '/api/validate', { method: 'POST', body: form, headers: { cookie } }))
            .status,
        403
    );
    assert.equal((await rawFetch(origin + '/api/admin/backup', { headers: { cookie } })).status, 403);
    assert.equal((await rawFetch(origin + '/api/audit', { headers: { cookie } })).status, 403);
    assert.equal(
        (
            await json(
                '/api/users',
                'POST',
                { nome: 'X Y', usuario: 'xy', perfil: 'admin', senha: 'abcdefgh12' },
                cookie
            )
        ).status,
        403
    );
});

test('operador valida e fica registrado como responsável e na auditoria', async () => {
    const cookie = await createUser('operadora', 'operador');
    const form = new FormData();
    form.append('xmls', new Blob([xml(962, 3)]), 'operador.xml');
    const response = await rawFetch(origin + '/api/validate', {
        method: 'POST',
        body: form,
        headers: { cookie },
    });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    const record = await (await fetch(origin + '/api/history/' + result.id)).json();
    assert.equal(record.usuario, 'Pessoa operadora');
    const events = await (await fetch(origin + '/api/audit?limit=50')).json();
    assert.ok(events.some(e => e.action === 'VALIDATION_COMPLETED' && e.user === 'Pessoa operadora'));
});

test('desativar conta ou trocar senha encerra as sessões abertas', async () => {
    const cookie = await createUser('temporario', 'operador');
    assert.equal((await rawFetch(origin + '/api/history', { headers: { cookie } })).status, 200);
    assert.equal((await json('/api/users/temporario', 'PATCH', { ativo: false }, adminCookie)).status, 200);
    assert.equal((await rawFetch(origin + '/api/history', { headers: { cookie } })).status, 401);
    assert.equal((await login('temporario', 'outra-senha-456')).status, 401);

    const second = await login('admin', ADMIN_PASSWORD);
    const change = await json(
        '/api/auth/password',
        'POST',
        { atual: ADMIN_PASSWORD, nova: 'nova-senha-789' },
        adminCookie
    );
    assert.equal(change.status, 200);
    assert.equal(
        (await rawFetch(origin + '/api/history', { headers: { cookie: second.cookie } })).status,
        401
    );
    assert.equal((await rawFetch(origin + '/api/history', { headers: { cookie: adminCookie } })).status, 200);
    assert.equal(
        (
            await json(
                '/api/auth/password',
                'POST',
                { atual: 'nova-senha-789', nova: ADMIN_PASSWORD },
                adminCookie
            )
        ).status,
        200
    );
});

test('o último administrador não pode ser rebaixado nem desativado', async () => {
    assert.equal((await json('/api/users/admin', 'PATCH', { perfil: 'auditor' }, adminCookie)).status, 409);
    assert.equal((await json('/api/users/admin', 'PATCH', { ativo: false }, adminCookie)).status, 409);
});

test('senha fraca é recusada e a senha não é gravada em texto', async () => {
    const weak = await json(
        '/api/users',
        'POST',
        { nome: 'Fraca Senha', usuario: 'fraca', perfil: 'operador', senha: '123' },
        adminCookie
    );
    assert.equal(weak.status, 400);
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(temp, 'NEXFIS.db'), { readOnly: true });
    const row = db.prepare("SELECT password_hash FROM usuarios WHERE username='admin'").get();
    db.close();
    assert.match(row.password_hash, /^scrypt\$/);
    assert.ok(!row.password_hash.includes(ADMIN_PASSWORD));
});

test('cookie de sessão é HttpOnly e SameSite=Strict', async () => {
    const response = await json('/api/auth/login', 'POST', { usuario: 'admin', senha: ADMIN_PASSWORD });
    const header = response.headers.get('set-cookie');
    assert.match(header, /HttpOnly/);
    assert.match(header, /SameSite=Strict/);
});

test('backup de versão anterior ao login continua restaurável', async () => {
    const AdmZip = require('adm-zip');
    const { DatabaseSync } = require('node:sqlite');
    const fs = require('node:fs');
    const backup = Buffer.from(await (await fetch(origin + '/api/admin/backup')).arrayBuffer());
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nexfis-old-'));
    const file = path.join(dir, 'NEXFIS.db');
    fs.writeFileSync(file, new AdmZip(backup).getEntry('NEXFIS.db').getData());
    const old = new DatabaseSync(file);
    for (const column of ['nome_completo', 'ativo', 'criado_em'])
        old.exec(`ALTER TABLE usuarios DROP COLUMN ${column}`);
    old.close();
    const zip = new AdmZip();
    zip.addFile('NEXFIS.db', fs.readFileSync(file));
    await rm(dir, { recursive: true, force: true });
    const preview = await fetch(origin + '/api/admin/restore/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip' },
        body: zip.toBuffer(),
    });
    assert.equal(preview.status, 200, await preview.clone().text());
});

test('senha só com números: aceita 10+ dígitos não óbvios e recusa curta ou sequência', async () => {
    const tentar = (usuario, senha) =>
        json(
            '/api/users',
            'POST',
            { nome: 'Senha Numérica', usuario, perfil: 'auditor', senha },
            adminCookie
        );
    assert.equal((await tentar('num-curta', '827461930')).status, 400);
    assert.equal((await tentar('num-seq', '1234567890')).status, 400);
    assert.equal((await tentar('num-rep', '7777777777')).status, 400);
    assert.equal((await tentar('num-ok', '8274619305')).status, 201);
    assert.equal((await login('num-ok', '8274619305')).status, 200);
});

test('LGPD: CPF do comprador é mascarado e CNPJ continua inteiro', () => {
    const { parseXml } = require('../lib/fiscal-parsers');
    const withDest = dest =>
        Buffer.from(xml(902, 10).replace('<det>', '<dest>' + dest + '<xNome>Fulano</xNome></dest><det>'));
    assert.equal(parseXml(withDest('<CPF>12345678909</CPF>'), 'a.xml').cnpjDestinatario, '***.456.789-**');
    assert.equal(
        parseXml(withDest('<CNPJ>11222333000181</CNPJ>'), 'b.xml').cnpjDestinatario,
        '11222333000181'
    );
});

test('LGPD: prazo de guarda de 11 anos, expurgo e limpeza dos arquivos', async () => {
    const { openStore } = require('../lib/sqlite-store');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nexfis-lgpd-'));
    const store = openStore(dir);
    try {
        const yearsAgo = years => new Date(Date.now() - years * 365.25 * 864e5).toISOString();
        const hash = c => c.repeat(64);
        const put = (id, data, docs) =>
            store.putValidation({ id, data, resumo: {}, results: docs }, () => {
                for (const d of docs)
                    store.db
                        .prepare('INSERT OR IGNORE INTO configuracoes(chave,valor_json) VALUES(?,?)')
                        .run('empresa:arquivo:' + d.hash, Buffer.from('xml'));
            });
        put('antiga', yearsAgo(12), [
            { hash: hash('a'), cnpjDestinatario: '12345678909' },
            { hash: hash('c') },
        ]);
        put('recente', yearsAgo(10), [{ hash: hash('b') }, { hash: hash('c') }]);
        // Validações antigas guardavam o CPF inteiro: a leitura já devolve mascarado.
        assert.equal(store.getValidation('antiga').results[0].cnpjDestinatario, '***.456.789-**');
        // Antes do prazo o banco recusa a exclusão, mesmo por SQL direto.
        assert.throws(() => store.db.exec("DELETE FROM validacoes WHERE id='recente'"), /prazo de guarda/);
        assert.equal(store.expiredSummary().validacoes, 1);
        assert.deepEqual(store.purgeExpired(), { validacoes: 1, arquivos: 1 });
        assert.equal(store.getValidation('antiga'), null);
        assert.ok(store.getValidation('recente'));
        const blobs = store.db
            .prepare("SELECT chave FROM configuracoes WHERE chave GLOB 'empresa:arquivo:*' ORDER BY chave")
            .all()
            .map(r => r.chave.slice(-1));
        assert.deepEqual(blobs, ['b', 'c']);
        assert.deepEqual(store.purgeExpired(), { validacoes: 0, arquivos: 0 });
    } finally {
        store.db.close();
        await rm(dir, { recursive: true, force: true });
    }
});

test('LGPD: banco antigo recebe o novo trigger e o expurgo exige confirmação', async () => {
    const { DatabaseSync } = require('node:sqlite');
    const { migrateSchema } = require('../lib/sqlite-store');
    const db = new DatabaseSync(':memory:');
    db.exec(`CREATE TABLE usuarios (username TEXT PRIMARY KEY, password_hash TEXT NOT NULL, role TEXT NOT NULL);
 CREATE TABLE validacoes (id TEXT PRIMARY KEY, data TEXT NOT NULL);
 CREATE TRIGGER proteger_validacoes_delete BEFORE DELETE ON validacoes BEGIN SELECT RAISE(ABORT,'x'); END;`);
    migrateSchema(db);
    const sql = db.prepare("SELECT sql FROM sqlite_schema WHERE name='proteger_validacoes_delete'").get().sql;
    assert.match(sql, /julianday/);
    db.close();

    const refused = await fetch(origin + '/api/admin/lgpd/expurgo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
    });
    assert.equal(refused.status, 400);
    const done = await fetch(origin + '/api/admin/lgpd/expurgo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmar: 'EXPURGAR' }),
    });
    assert.equal(done.status, 200);
    assert.equal((await done.json()).validacoes, 0);
    const summary = await (await fetch(origin + '/api/admin/lgpd/expurgo')).json();
    assert.equal(summary.prazoMeses, 132);
    assert.equal((await rawFetch(origin + '/api/admin/lgpd/expurgo')).status, 401);
    assert.equal((await rawFetch(origin + '/privacidade.html')).status, 200);
});

test('chave ou CNPJ inválido vai para Conferir mesmo com valor igual ao relatório', async () => {
    const valid = xml(951, 25);
    // Último dígito da chave trocado: dígito verificador incorreto.
    const badKey = xml(952, 25).replace(
        keyFor(952),
        keyFor(952).slice(0, 43) + ((+keyFor(952)[43] + 1) % 10)
    );
    // Emitente com CNPJ inexistente (dígitos verificadores errados).
    const badCnpj = xml(953, 25).replace('</ide>', '</ide><emit><CNPJ>11222333000100</CNPJ></emit>');
    // vNF fora da soma dos componentes fica só como observação.
    const odd = xml(954, 25).replace('<vNF>25</vNF>', '<vOutro>1</vOutro><vNF>25</vNF>');
    const data = await validate(
        [
            ['valida', valid],
            ['chave', badKey],
            ['cnpj', badCnpj],
            ['vnf', odd],
        ],
        '951 / 1;25,00\n952 / 1;25,00\n953 / 1;25,00\n954 / 1;25,00'
    );
    const byNumber = Object.fromEntries(data.results.map(r => [r.numero, r]));
    assert.equal(byNumber['951'].status, 'OK');
    assert.equal(byNumber['952'].status, 'CONFERIR');
    assert.ok(byNumber['952'].observacoes.some(o => o.startsWith('Chave de acesso inválida')));
    assert.equal(byNumber['953'].status, 'CONFERIR');
    assert.ok(byNumber['953'].observacoes.some(o => o.startsWith('CNPJ do emitente inválido')));
    assert.equal(byNumber['954'].status, 'OK');
    assert.ok(byNumber['954'].observacoes.some(o => o.startsWith('vNF')));
});

test('licença e código-fonte ficam acessíveis sem login (AGPL-3.0, seção 13)', async () => {
    const license = await rawFetch(origin + '/LICENSE.txt');
    assert.equal(license.status, 200);
    assert.match(await license.text(), /GNU AFFERO GENERAL PUBLIC LICENSE/);
    const source = await rawFetch(origin + '/codigo-fonte', { redirect: 'manual' });
    assert.equal(source.status, 302);
    assert.match(source.headers.get('location'), /^https:\/\/github\.com\//);
});

test('rede de casa: só com a opção ligada, só IP privado e sem restaurar backup pela rede', async () => {
    const http = require('http');
    const call = (port, host, pathName, method = 'GET', headers = {}) =>
        new Promise((resolve, reject) => {
            const req = http.request(
                { host: '127.0.0.1', port, path: pathName, method, headers: { Host: host, ...headers } },
                res => {
                    res.resume();
                    res.on('end', () => resolve(res.statusCode));
                }
            );
            req.on('error', reject);
            req.end();
        });
    const fetchHost = (port, host, pathName, method, headers = {}, body) =>
        new Promise((resolve, reject) => {
            const req = http.request(
                { host: '127.0.0.1', port, path: pathName, method, headers: { Host: host, ...headers } },
                res => {
                    res.resume();
                    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers }));
                }
            );
            req.on('error', reject);
            req.end(body);
        });
    // Servidor padrão: a rede de casa fica desligada.
    const mainPort = new URL(origin).port;
    assert.equal(await call(mainPort, '192.168.0.10:4110', '/api/health'), 403);
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nexfis-lan-'));
    const lan = spawn(process.execPath, ['server.js'], {
        cwd: path.join(__dirname, '..'),
        env: { ...process.env, PORT: '0', NEXFIS_REDE_LOCAL: '1', XML_VALIDATOR_DATA_DIR: dir },
        stdio: ['ignore', 'pipe', 'ignore'],
    });
    try {
        const [ready] = await once(lan.stdout, 'data');
        const port = /localhost:(\d+)/.exec(String(ready))[1];
        assert.equal(await call(port, '192.168.0.10:4110', '/api/health'), 200);
        assert.equal(await call(port, '10.0.0.5:4110', '/api/health'), 200);
        assert.equal(await call(port, '172.20.1.2:4110', '/api/health'), 200);
        assert.equal(await call(port, '8.8.8.8:4110', '/api/health'), 403);
        assert.equal(await call(port, 'nexfis.exemplo.com:4110', '/api/health'), 403);
        assert.equal(await call(port, '192.168.0.300:4110', '/api/health'), 403);
        // O primeiro administrador não pode ser criado pela rede.
        const setupBody = JSON.stringify({ nome: 'Ana Souza', usuario: 'ana', senha: 'senha-segura-123' });
        const json = { 'Content-Type': 'application/json' };
        const viaLan = await fetchHost(port, '192.168.0.10:4110', '/api/auth/setup', 'POST', json, setupBody);
        assert.equal(viaLan.status, 403);
        const local = await fetchHost(port, `127.0.0.1:${port}`, '/api/auth/setup', 'POST', json, setupBody);
        assert.equal(local.status, 200);
        const cookie = /nexfis_sessao=[^;]+/.exec(local.headers['set-cookie'].join(';'))[0];
        // Restaurar backup continua exigindo o endereço do próprio computador, mesmo com login de admin.
        const restore = await fetchHost(port, '192.168.0.10:4110', '/api/admin/restore/preview', 'POST', {
            Cookie: cookie,
            'Content-Type': 'application/zip',
        });
        assert.equal(restore.status, 403);
        // Pela rede, o login funciona normalmente.
        const login = await fetchHost(
            port,
            '192.168.0.10:4110',
            '/api/auth/login',
            'POST',
            json,
            JSON.stringify({ usuario: 'ana', senha: 'senha-segura-123' })
        );
        assert.equal(login.status, 200);
    } finally {
        lan.kill();
        await rm(dir, { recursive: true, force: true });
    }
});

test('consulta de nota pela chave ou pelo conteúdo do QR Code do cupom', async () => {
    await validate([['qr.xml', xml(961, 42)]], '961 / 1;40,00');
    const qr = `https://www.sefaz.mt.gov.br/nfce/consulta?p=${keyFor(961)}|2|1|1|ABCDEF`;
    const found = await (await fetch(origin + '/api/notas/' + encodeURIComponent(qr))).json();
    assert.equal(found.chave, keyFor(961));
    assert.equal(found.nota.numero, '961');
    assert.equal(found.validacoes[0].status, 'DIVERGENTE');
    assert.equal(found.validacoes[0].valorRelatorio, 40);
    const missing = await (await fetch(origin + '/api/notas/' + keyFor(987654))).json();
    assert.equal(missing.nota, null);
    assert.deepEqual(missing.validacoes, []);
    assert.equal((await fetch(origin + '/api/notas/123')).status, 400);
    assert.equal((await rawFetch(origin + '/api/notas/' + keyFor(961))).status, 401);
});

test('celular conectado recebe avisos com token próprio, que pode ser cortado', async () => {
    const operador = await createUser('celular.op', 'operador');
    // Conectar exige a sessão do portal; o token aparece uma única vez.
    assert.equal((await json('/api/dispositivos', 'POST', { nome: 'Galaxy' })).status, 401);
    const linked = await json('/api/dispositivos', 'POST', { nome: 'Galaxy <b>A54</b>' }, operador);
    assert.equal(linked.status, 201);
    const { id, token, cursor } = await linked.json();
    assert.match(token, /^nxd_[A-Za-z0-9_-]{43}$/);
    const news = desde =>
        rawFetch(origin + '/api/app/novidades?desde=' + desde, {
            headers: { authorization: 'Bearer ' + token },
        });

    // O token não abre o portal nem as validações.
    assert.equal(
        (await rawFetch(origin + '/api/history', { headers: { authorization: 'Bearer ' + token } })).status,
        401
    );
    assert.equal((await rawFetch(origin + '/api/app/novidades?desde=0')).status, 401);

    const empty = await (await news(cursor)).json();
    assert.deepEqual(empty.itens, []);
    const result = await validate([['cel.xml', xml(9701, 10)]], '9701 / 1;12,00');
    const first = await (await news(empty.cursor)).json();
    assert.equal(first.itens.length, 1);
    assert.equal(first.itens[0].titulo, 'Validação com pendências');
    assert.equal(first.itens[0].validacao, result.id);
    assert.match(first.itens[0].texto, /1 nota · 1 divergente/);
    assert.deepEqual((await (await news(first.cursor)).json()).itens, []);
    // Cursor à frente do log (ex.: backup restaurado) recomeça do fim sem quebrar.
    assert.equal((await news(99999999)).status, 200);

    // Administrador vê o celular de todos e é avisado de celular novo; o operador não.
    const adminLinked = await (
        await json('/api/dispositivos', 'POST', { nome: 'Admin' }, adminCookie)
    ).json();
    await json('/api/dispositivos', 'POST', { nome: 'Segundo' }, operador);
    const adminNews = await (
        await rawFetch(origin + '/api/app/novidades?desde=' + adminLinked.cursor, {
            headers: { authorization: 'Bearer ' + adminLinked.token },
        })
    ).json();
    assert.ok(adminNews.itens.some(item => item.titulo === 'Novo celular conectado'));
    assert.ok(!adminNews.itens.some(item => /Admin —/.test(item.texto)));
    const opNews = await (await news(first.cursor)).json();
    assert.ok(!opNews.itens.some(item => item.titulo === 'Novo celular conectado'));
    const all = await (await json('/api/dispositivos', 'GET', null, adminCookie)).json();
    assert.equal(all.todos, true);
    assert.ok(all.dispositivos.some(d => d.id === id && d.nome === 'Galaxy bA54/b'));
    const mine = await (await json('/api/dispositivos', 'GET', null, operador)).json();
    assert.equal(mine.todos, false);
    assert.ok(mine.dispositivos.every(d => d.usuario === 'celular.op'));
    // Operador não desconecta celular de outra pessoa.
    assert.equal((await json('/api/dispositivos/' + adminLinked.id, 'DELETE', null, operador)).status, 404);

    // Desconectar nas Configurações corta o token na hora.
    assert.equal((await json('/api/dispositivos/' + id, 'DELETE', null, adminCookie)).status, 200);
    const revoked = await news(0);
    assert.equal(revoked.status, 401);
    assert.equal((await revoked.json()).code, 'DEVICE_REVOKED');

    // Desativar a conta também corta os celulares dela.
    const other = await (await json('/api/dispositivos', 'POST', { nome: 'Terceiro' }, operador)).json();
    assert.equal((await json('/api/users/celular.op', 'PATCH', { ativo: false }, adminCookie)).status, 200);
    assert.equal(
        (
            await rawFetch(origin + '/api/app/novidades?desde=0', {
                headers: { authorization: 'Bearer ' + other.token },
            })
        ).status,
        401
    );
    // O próprio app pode desligar as notificações.
    const off = await rawFetch(origin + '/api/app/dispositivo', {
        method: 'DELETE',
        headers: { authorization: 'Bearer ' + adminLinked.token },
    });
    assert.equal(off.status, 200);
    const actions = (await (await fetch(origin + '/api/audit?limit=500')).json()).map(x => x.action);
    assert.ok(actions.includes('DEVICE_LINKED') && actions.includes('DEVICE_REVOKED'));
});

test('sininho do portal mostra os avisos sem renovar a sessão', async () => {
    const recent = await (await json('/api/notificacoes', 'GET', null, adminCookie)).json();
    assert.ok(Array.isArray(recent.itens) && Number.isInteger(recent.cursor));
    assert.equal((await json('/api/notificacoes')).status, 401);
    await validate([['sino.xml', xml(9801, 10)]], '9801 / 1;10,00');
    const news = await (
        await rawFetch(origin + '/api/notificacoes?desde=' + recent.cursor, {
            headers: { cookie: adminCookie, 'x-nexfis-background': '1' },
        })
    ).json();
    assert.equal(news.itens[0].titulo, 'Validação concluída');
    assert.match(news.itens[0].texto, /1 nota · tudo certo/);
    assert.ok(news.cursor > recent.cursor);
});

test('app do celular: versão publicada e download do APK sem login', async () => {
    const fs = require('node:fs/promises');
    assert.equal((await rawFetch(origin + '/api/app/versao')).status, 404);
    assert.equal((await rawFetch(origin + '/app/NEXFIS-celular.apk')).status, 404);
    const apk = Buffer.from('PK fake apk');
    const sha256 = require('node:crypto').createHash('sha256').update(apk).digest('hex');
    await fs.writeFile(path.join(appDir, 'NEXFIS-celular.apk'), apk);
    await fs.writeFile(
        path.join(appDir, 'versao.json'),
        JSON.stringify({ versao: '1.3.0', build: 500123, sha256 })
    );
    const info = await (await rawFetch(origin + '/api/app/versao')).json();
    assert.deepEqual(info, {
        versao: '1.3.0',
        build: 500123,
        sha256,
        tamanho: apk.length,
        url: '/app/NEXFIS-celular.apk',
    });
    const download = await rawFetch(origin + '/app/NEXFIS-celular.apk');
    assert.equal(download.status, 200);
    assert.equal(download.headers.get('content-type'), 'application/vnd.android.package-archive');
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), apk);
});

test('painel: período, comparação e lista de notas por categoria', async () => {
    await validate(
        [
            ['p1.xml', xml(97001, 10)],
            ['p2.xml', xml(97002, 20)],
            ['p3.xml', xml(97003, 30)],
        ],
        '97001 / 1;10,00\n97002 / 1;25,00\n97009 / 1;5,00'
    );
    const periodo = await (await fetch(origin + '/api/stats/periodo?dias=30')).json();
    assert.equal(periodo.dias, 30);
    assert.ok(periodo.atual.total >= 3);
    assert.equal(periodo.anterior.total, 0);
    const tudo = await (await fetch(origin + '/api/stats/periodo')).json();
    assert.equal(tudo.dias, null);
    assert.equal(tudo.anterior, null);
    assert.deepEqual(tudo.atual, await (await fetch(origin + '/api/stats/cumulative')).json());

    const lista = async (categoria, extra = '') =>
        (await fetch(origin + `/api/stats/notas?categoria=${categoria}&dias=30${extra}`)).json();
    const revisar = await lista('revisar', '&q=97002');
    assert.equal(revisar.total, 1);
    assert.equal(revisar.itens[0].status, 'DIVERGENTE');
    assert.equal(revisar.itens[0].valor, 20);
    assert.equal(revisar.itens[0].valorRelatorio, 25);
    assert.ok(revisar.itens[0].validacao);
    const faltantes = await lista('faltantes', '&q=97003');
    assert.equal(faltantes.itens[0].numero, '97003');
    const linhas = await lista('linhasSemXml', '&q=97009');
    assert.equal(linhas.itens[0].status, 'SEM_XML');
    assert.equal(linhas.itens[0].valor, 5);
    const poucos = await lista('ok', '&limite=1');
    assert.equal(poucos.mostrando, 1);
    assert.equal((await fetch(origin + '/api/stats/notas?categoria=xyz')).status, 400);
    assert.equal((await rawFetch(origin + '/api/stats/notas?categoria=ok')).status, 401);
});
