const assert = require('node:assert/strict');
const cp = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { selectExtractor } = require('../lib/archive-extractor');

test('listagem de compactado com milhares de XMLs não estoura o buffer do 7-Zip', () => {
    const bin = require('7zip-bin').path7za;
    try {
        fs.chmodSync(bin, 0o755);
    } catch {}
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexfis-7z-'));
    try {
        const src = path.join(dir, 'xmls');
        fs.mkdirSync(src);
        // Nomes longos geram uma listagem acima de 4 MB com menos arquivos.
        const prefix = 'NFCe-51261206078468000185650980000-'.repeat(5);
        const count = 15000;
        for (let n = 1; n <= count; n++)
            fs.writeFileSync(path.join(src, prefix + String(n).padStart(9, '0') + '-procNFe.xml'), '<x/>');
        const archive = path.join(dir, 'lote.7z');
        cp.execFileSync(bin, ['a', '-mx0', archive, path.join(src, '*.xml')], { stdio: 'ignore' });
        const { listing } = selectExtractor('lote.7z', archive);
        assert.ok(listing.length > 4 * 1024 * 1024, 'a listagem deveria passar de 4 MB');
        assert.equal((listing.match(/^Path = .+\.xml$/gm) || []).length, count);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('zip bomb com tamanho declarado falso é recusado sem descompactar tudo', () => {
    const AdmZip = require('adm-zip');
    const { extractArchiveXml } = require('../lib/archive-extractor');
    const zip = new AdmZip();
    zip.addFile('bomba.xml', Buffer.alloc(40 * 1024 * 1024, 32));
    const buffer = zip.toBuffer();
    for (const declared of [100, 0]) {
        const copy = Buffer.from(buffer);
        copy.writeUInt32LE(declared, copy.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04])) + 22);
        copy.writeUInt32LE(declared, copy.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 24);
        assert.throws(() => extractArchiveXml(copy, 'bomba.zip'), /possível arquivo malicioso/);
    }
});

test('XML com expansão exponencial de entidades (billion laughs) não trava a leitura', () => {
    const { parseXml } = require('../lib/fiscal-parsers');
    let doctype = '<!DOCTYPE x [<!ENTITY a0 "HAHAHAHAHA">';
    for (let i = 1; i < 10; i++) doctype += `<!ENTITY a${i} "${`&a${i - 1};`.repeat(10)}">`;
    doctype += ']>';
    const xml = `<?xml version="1.0"?>${doctype}<nfeProc><NFe><infNFe Id="NFe1"><ide><mod>55</mod><nNF>&a9;</nNF></ide></infNFe></NFe></nfeProc>`;
    const started = Date.now();
    const doc = parseXml(Buffer.from(xml), 'risadas.xml');
    assert.ok(Date.now() - started < 2000);
    assert.ok(String(doc.numero).length < 100);
});

test('extração isolada devolve os mesmos XMLs da extração direta', async () => {
    const AdmZip = require('adm-zip');
    const { extractArchiveXml } = require('../lib/archive-extractor');
    const { extractArchiveIsolated } = require('../lib/isolated');
    const zip = new AdmZip();
    zip.addFile('a/nota1.xml', Buffer.from('<x>1</x>'));
    zip.addFile('nota2.XML', Buffer.from('<x>' + 'ç'.repeat(5000) + '</x>'));
    zip.addFile('leia-me.txt', Buffer.from('ignorar'));
    const buffer = zip.toBuffer();
    const direct = extractArchiveXml(buffer, 'lote.zip');
    const isolated = await extractArchiveIsolated(buffer, 'lote.zip');
    assert.deepEqual(
        isolated.map(e => [e.name, e.buffer.toString('utf8')]),
        direct.map(e => [e.name, e.buffer.toString('utf8')])
    );
    assert.ok(Buffer.isBuffer(isolated[0].buffer));
});

test('arquivo que passa do tempo limite é interrompido com mensagem clara', async () => {
    const AdmZip = require('adm-zip');
    const { extractArchiveIsolated } = require('../lib/isolated');
    const zip = new AdmZip();
    zip.addFile('nota.xml', Buffer.from('<x/>'));
    await assert.rejects(
        extractArchiveIsolated(zip.toBuffer(), 'lento.zip', { timeoutMs: 1, memoryMb: 256 }),
        /Tempo limite/
    );
});

test('falha dentro do processo isolado vira erro tratado, sem derrubar o chamador', async () => {
    const { extractArchiveIsolated, extractPdfIsolated } = require('../lib/isolated');
    await assert.rejects(
        extractArchiveIsolated(Buffer.from('não é zip'), 'falso.zip'),
        /não é um arquivo ZIP/
    );
    const pdf = await extractPdfIsolated(Buffer.from('%PDF-1.7 quebrado'));
    assert.equal(pdf.text, null);
});

test('RAR real é extraído quando o 7-Zip com suporte a RAR está instalado', t => {
    const { execFileSync } = cp;
    const rarAvailable = (() => {
        try {
            execFileSync('rar', ['-?'], { stdio: 'ignore' });
            return fs.existsSync('/usr/bin/7z') || fs.existsSync('/usr/bin/7zz');
        } catch {
            return false;
        }
    })();
    if (process.platform === 'win32' || !rarAvailable) return t.skip('rar/7-Zip com RAR não instalados');
    const { extractArchiveXml } = require('../lib/archive-extractor');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexfis-rar-'));
    try {
        fs.mkdirSync(path.join(dir, 'sub'));
        fs.writeFileSync(path.join(dir, 'a.xml'), '<x>1</x>');
        fs.writeFileSync(path.join(dir, 'sub', 'b.xml'), '<x>2</x>');
        execFileSync('rar', ['a', '-r', '-inul', 'lote.rar', 'a.xml', 'sub/b.xml'], { cwd: dir });
        const entries = extractArchiveXml(fs.readFileSync(path.join(dir, 'lote.rar')), 'lote.rar');
        assert.deepEqual(entries.map(e => [e.name, e.buffer.toString()]).sort(), [
            ['a.xml', '<x>1</x>'],
            ['sub/b.xml', '<x>2</x>'],
        ]);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
