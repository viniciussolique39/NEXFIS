/** Leitura de arquivos compactados sem extração em diretórios do usuário. */
const AdmZip = require('adm-zip');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const MAX_FILES = 30000;
const MAX_XML_BYTES = 12 * 1024 * 1024;
const MAX_TOTAL_BYTES = 512 * 1024 * 1024;

function archiveExecutables(filename) {
    const candidates = [];
    if (process.env.SEVEN_ZIP_PATH) candidates.push(process.env.SEVEN_ZIP_PATH);
    if (process.platform === 'win32') {
        for (const root of [
            process.env.ProgramFiles,
            process.env['ProgramFiles(x86)'],
            'C:\\Program Files',
            'C:\\Program Files (x86)',
        ]) {
            if (root) candidates.push(path.join(root, '7-Zip', '7z.exe'));
        }
        candidates.push('7z.exe', '7zz.exe');
    } else {
        // Linux: 7-Zip oficial (7zz) ou o pacote 7zip do Ubuntu/Debian (7z), que lê RAR com o 7zip-rar.
        candidates.push('/usr/bin/7zz', '/usr/bin/7z', '7zz', '7z');
    }
    // O 7za distribuído pelo npm não oferece suporte confiável a RAR/RAR5.
    if (!/\.rar$/i.test(filename)) {
        try {
            candidates.push(require('7zip-bin').path7za);
        } catch {}
    }
    return [...new Set(candidates)];
}
function run7z(binary, args, maxBuffer = 4 * 1024 * 1024) {
    const result = spawnSync(binary, args, { encoding: null, maxBuffer, timeout: 90000, windowsHide: true });
    if (result.error) throw result.error;
    if (result.status !== 0) {
        const diagnostic = Buffer.concat([
            result.stderr || Buffer.alloc(0),
            result.stdout || Buffer.alloc(0),
        ]).toString('utf8');
        const reason = /Wrong password|password is incorrect/i.test(diagnostic)
            ? 'Arquivo protegido por senha.'
            : /Unsupported Method|Can not open the file as archive|Is not archive|Unsupported archive/i.test(
                    diagnostic
                )
              ? 'Formato RAR não suportado pelo extrator ou arquivo danificado.'
              : 'Não foi possível abrir o arquivo compactado (código ' + result.status + ').';
        throw new Error(reason);
    }
    return result.stdout;
}
function selectExtractor(filename, archivePath) {
    let lastError;
    for (const candidate of archiveExecutables(filename)) {
        try {
            // A listagem detalhada ocupa ~200-450 bytes por arquivo; 4 MB estourava antes do limite de 30.000 XMLs.
            const listing = run7z(candidate, ['l', '-slt', '-p-', archivePath], 64 * 1024 * 1024);
            return { exe: candidate, listing: listing.toString('utf8') };
        } catch (error) {
            lastError = error;
        }
    }
    if (/\.rar$/i.test(filename)) {
        throw new Error(
            'Não foi possível ler o RAR. Instale o 7-Zip completo (7z.exe) no Windows, reinicie o serviço NEXFIS e tente novamente. Se persistir, extraia o RAR e envie os XMLs ou um ZIP. Detalhe: ' +
                (lastError?.message || 'extrator indisponível')
        );
    }
    throw new Error('Falha ao abrir o arquivo compactado: ' + (lastError?.message || '7-Zip indisponível'));
}
function detectArchiveType(buffer) {
    if (
        buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) ||
        buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
    )
        return 'zip';
    if (
        buffer.subarray(0, 7).equals(Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00])) ||
        buffer.subarray(0, 8).equals(Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]))
    )
        return 'rar';
    if (buffer.subarray(0, 6).equals(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))) return '7z';
    return null;
}
function extractArchiveXml(buffer, filename) {
    const detected = detectArchiveType(buffer);
    if (!detected) throw new Error('O conteúdo não é um arquivo ZIP, RAR ou 7z válido.');
    filename = 'entrada.' + detected;
    const found = [];
    let total = 0;
    const add = (name, data) => {
        if (!/\.xml$/i.test(name)) return;
        if (found.length >= MAX_FILES) throw new Error('Limite de 30.000 XMLs por arquivo compactado.');
        if (data.length > MAX_XML_BYTES) throw new Error('XML excede 12 MB: ' + name);
        total += data.length;
        if (total > MAX_TOTAL_BYTES)
            throw new Error('Conteúdo XML descompactado excede 512 MB. Divida o lote.');
        found.push({ name, buffer: data });
    };
    if (/\.zip$/i.test(filename)) {
        const archive = new AdmZip(buffer);
        for (const entry of archive.getEntries()) {
            if (entry.isDirectory || !/\.xml$/i.test(entry.entryName)) continue;
            if (entry.header.size > MAX_XML_BYTES) throw new Error('XML excede 12 MB: ' + entry.entryName);
            let data;
            try {
                // O adm-zip limita a descompactação ao tamanho declarado: bloqueia "zip bombs".
                data = entry.getData();
            } catch {
                throw new Error(
                    'ZIP danificado ou com tamanho declarado falso (possível arquivo malicioso): ' +
                        entry.entryName
                );
            }
            add(entry.entryName, data);
        }
        return found;
    }
    if (!/\.(rar|7z)$/i.test(filename)) throw new Error('Extensão de arquivo não suportada.');
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'NEXFIS-archive-'));
    const archivePath = path.join(temp, 'entrada' + path.extname(filename).toLowerCase());
    try {
        fs.writeFileSync(archivePath, buffer, { mode: 0o600 });
        const { exe, listing } = selectExtractor(filename, archivePath);
        const records = listing.split(/\r?\n\s*\r?\n/);
        const entries = [];
        for (const record of records) {
            const name = /^Path = (.+)$/m.exec(record)?.[1];
            const size = Number(/^Size = (\d+)$/m.exec(record)?.[1]);
            const folder = /^Folder = \+$/m.test(record);
            if (!name || folder || !/\.xml$/i.test(name)) continue;
            if (entries.length >= MAX_FILES) throw new Error('Limite de 30.000 XMLs por arquivo compactado.');
            if (!Number.isSafeInteger(size) || size > MAX_XML_BYTES)
                throw new Error('XML excede 12 MB: ' + name);
            total += size;
            if (total > MAX_TOTAL_BYTES)
                throw new Error('Conteúdo XML descompactado excede 512 MB. Divida o lote.');
            entries.push(name);
        }
        // Extrai todos os XMLs em uma única execução, evitando iniciar o 7-Zip milhares de vezes.
        // O modo "e" descarta caminhos internos e impede escrita fora do diretório temporário.
        const outputDir = path.join(temp, 'xmls');
        fs.mkdirSync(outputDir, { mode: 0o700 });
        // Nomes repetidos em subpastas poderiam sobrescrever arquivos: rejeitar sem perder dados.
        const basenames = new Set();
        for (const name of entries) {
            const base = path.win32.basename(name.replace(/\\/g, '/'));
            const normalized = base.toLocaleLowerCase();
            if (basenames.has(normalized)) throw new Error('Nomes XML repetidos dentro do RAR: ' + base);
            basenames.add(normalized);
        }
        run7z(exe, ['e', '-y', '-p-', '-o' + outputDir, archivePath, '*.xml', '-r'], 8 * 1024 * 1024);
        total = 0;
        for (const name of entries) {
            const base = path.win32.basename(name.replace(/\\/g, '/'));
            const extracted = path.join(outputDir, base);
            if (!fs.existsSync(extracted)) throw new Error('XML não extraído: ' + name);
            const stat = fs.statSync(extracted);
            if (stat.size > MAX_XML_BYTES) throw new Error('XML excede 12 MB: ' + name);
            add(name, fs.readFileSync(extracted));
        }
        return found;
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}
module.exports = { extractArchiveXml, detectArchiveType, selectExtractor };
