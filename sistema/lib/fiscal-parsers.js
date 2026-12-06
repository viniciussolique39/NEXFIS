'use strict';
const { fiscalWarnings } = require('./fiscal-checks');
const crypto = require('crypto');
const { maskCpf } = require('./privacy');
const { XMLParser, XMLValidator } = require('fast-xml-parser');

const parser = new XMLParser({
    ignoreAttributes: false,
    removeNSPrefix: true,
    parseTagValue: false,
    trimValues: true,
});
const arr = x => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
const num = x => {
    const n = Number(String(x ?? '0').replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
};
const digits = x =>
    String(x ?? '')
        .replace(/\D/g, '')
        .replace(/^0+(?=\d)/, '');
const find = (obj, key) => {
    if (!obj || typeof obj !== 'object') return undefined;
    if (Object.prototype.hasOwnProperty.call(obj, key)) return obj[key];
    for (const v of Object.values(obj)) {
        const r = find(v, key);
        if (r !== undefined) return r;
    }
};
const text = x => (typeof x === 'object' ? (x?.['#text'] ?? '') : String(x ?? ''));
function parseXml(buffer, name) {
    // Respeita a codificação declarada no XML e não substitui bytes inválidos silenciosamente.
    let encoding = 'utf-8';
    if (buffer[0] === 0xff && buffer[1] === 0xfe) encoding = 'utf-16le';
    else if (buffer[0] === 0xfe && buffer[1] === 0xff) encoding = 'utf-16be';
    else {
        const header = buffer.subarray(0, 256).toString('latin1');
        const declared = header.match(/<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']/i)?.[1];
        if (declared) encoding = declared.toLowerCase();
    }
    let raw;
    try {
        raw = new TextDecoder(encoding, { fatal: true }).decode(buffer).replace(/^\uFEFF/, '');
    } catch (e) {
        throw Error(`Falha na codificação do XML (${encoding}): ${e.message}`);
    }
    const validation = XMLValidator.validate(raw);
    if (validation !== true) {
        const detail = validation?.err;
        throw Error(
            `XML malformado${detail ? ` (linha ${detail.line}, coluna ${detail.col}: ${detail.msg})` : ': estrutura inválida'}`
        );
    }
    const doc = parser.parse(raw),
        inf = find(doc, 'infNFe');
    if (!inf) throw Error('Não é um XML de NF-e/NFC-e (infNFe ausente)');
    const ide = inf.ide || {},
        total = inf.total?.ICMSTot || {},
        prot = find(doc, 'infProt') || {},
        ev = find(doc, 'infEvento') || {};
    if (!['55', '65'].includes(String(text(ide.mod))))
        throw Error('Somente NF-e modelo 55 e NFC-e modelo 65');
    const items = arr(inf.det),
        sum = items.reduce((a, i) => a + num(i.prod?.vProd), 0);
    const status = String(text(prot.cStat) || text(ev.cStat) || '');
    const ambiente = text(ide.tpAmb || prot.tpAmb);
    const homologacao = text(ide.tpAmb) === '2' || text(prot.tpAmb) === '2';
    const key = String(inf['@_Id'] || '').replace(/^NFe/, '');
    const alerts = fiscalWarnings({
        key,
        ide,
        issuer: text(inf.emit?.CNPJ),
        protocol: prot,
        total,
        number: num,
    });
    const situation = homologacao
        ? 'HOMOLOGAÇÃO'
        : ['100', '150'].includes(status)
          ? 'AUTORIZADA'
          : ['101', '135', '151', '155'].includes(status)
            ? 'CANCELADA'
            : ['110', '301', '302', '303'].includes(status)
              ? 'DENEGADA'
              : status
                ? 'OUTRA / VERIFICAR'
                : 'SEM PROTOCOLO';
    return {
        modelo: text(ide.mod),
        arquivo: name,
        numero: text(ide.nNF),
        serie: text(ide.serie),
        chave: key,
        ambiente,
        homologacao,
        avisosFiscais: alerts,
        emissao: text(ide.dhEmi || ide.dEmi),
        valor: num(total.vNF),
        produtos: num(total.vProd),
        somaItens: sum,
        frete: num(total.vFrete),
        desconto: num(total.vDesc),
        situacao: situation,
        cstat: status,
        emitente: text(inf.emit?.xNome),
        cnpj: text(inf.emit?.CNPJ),
        hash: crypto.createHash('sha256').update(buffer).digest('hex'),
        destinatario: text(inf.dest?.xNome),
        cnpjDestinatario: text(inf.dest?.CNPJ) || maskCpf(text(inf.dest?.CPF)),
        natureza: text(ide.natOp),
        protocolo: text(prot.nProt),
        tributos: {
            icms: num(total.vICMS),
            pis: num(total.vPIS),
            cofins: num(total.vCOFINS),
            ipi: num(total.vIPI),
        },
        itens: items.map(i => ({
            codigo: text(i.prod?.cProd),
            descricao: text(i.prod?.xProd),
            ncm: text(i.prod?.NCM),
            cfop: text(i.prod?.CFOP),
            quantidade: num(i.prod?.qCom),
            unitario: num(i.prod?.vUnCom),
            total: num(i.prod?.vProd),
        })),
    };
}
function money(x) {
    let s = x.replace(/[^\d,.-]/g, '');
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    return Number(s);
}
const moneyRx = /(?<![\d/])(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}(?!\d)/g;
const pairRx = /\b(\d{1,12})\s*\/\s*(\d{1,5})\b/g;
function reportRows(raw, valueColumn = -1) {
    const rows = [];
    for (const [i, line] of raw.split(/\r?\n/).entries()) {
        const matches = [...line.matchAll(pairRx)].filter(
            m => !/\d{2}\/\d{2}\/\d{4}/.test(line.slice(Math.max(0, m.index - 3), m.index + m[0].length + 5))
        );
        if (!matches.length) continue;
        const m = matches.sort((a, b) => b[1].length - a[1].length)[0];
        const vals = [...line.matchAll(moneyRx)].map(v => money(v[0])).filter(Number.isFinite);
        if (!vals.length) continue;
        rows.push({
            numero: m[1],
            serie: m[2],
            valor: vals.at(valueColumn) ?? null,
            frete: vals.length >= 4 ? vals.at(-4) : null,
            desconto: vals.length >= 2 ? vals.at(-2) : null,
            linha: i + 1,
            original: line.slice(0, 500),
        });
    }
    return rows;
}
// Leitura do PDF do relatório preservando colunas (agrupa textos pela altura na página).
// isEvalSupported: false desliga a compilação de código a partir do PDF (defesa contra PDFs maliciosos).
async function extractPdfText(buffer) {
    try {
        const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
        const task = pdfjs.getDocument({
            data: new Uint8Array(buffer),
            stopAtErrors: false,
            disableFontFace: true,
            useSystemFonts: true,
            isEvalSupported: false,
            verbosity: pdfjs.VerbosityLevel.ERRORS,
        });
        const doc = await task.promise;
        const lines = [];
        try {
            for (let n = 1; n <= doc.numPages; n++) {
                const page = await doc.getPage(n);
                const content = await page.getTextContent();
                const groups = [];
                for (const item of content.items) {
                    if (!item.str?.trim()) continue;
                    const x = item.transform[4];
                    const y = item.transform[5];
                    let group = groups.find(g => Math.abs(g.y - y) < 2.4);
                    if (!group) {
                        group = { y, items: [] };
                        groups.push(group);
                    }
                    group.items.push({ x, str: item.str.trim() });
                }
                groups.sort((a, b) => b.y - a.y);
                for (const g of groups) {
                    g.items.sort((a, b) => a.x - b.x);
                    lines.push(g.items.map(i => i.str).join('  '));
                }
            }
        } finally {
            await task.destroy();
        }
        if (lines.length) return { text: lines.join('\n'), engine: 'pdfjs-positioned' };
        return {
            text: null,
            engine: null,
            diagnostic: 'PDF sem texto selecionável (pode ser digitalizado).',
        };
    } catch (e) {
        return { text: null, engine: null, diagnostic: 'Leitura do PDF: ' + e.message };
    }
}
function csvRows(raw, valueColumn = -1) {
    const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/),
        rows = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i],
            cells = line.split(line.includes(';') ? ';' : ','),
            m = cells.map(c => c.trim().match(/^(\d{1,12})\s*\/\s*(\d{1,5})$/)).find(Boolean);
        if (!m) continue;
        const vals = cells
            .flatMap(c => [...c.matchAll(moneyRx)].map(v => money(v[0])))
            .filter(Number.isFinite);
        if (!vals.length) continue;
        rows.push({
            numero: m[1],
            serie: m[2],
            valor: vals.at(valueColumn) ?? null,
            frete: null,
            desconto: null,
            linha: i + 1,
            original: line.slice(0, 500),
        });
    }
    return rows;
}

module.exports = { parseXml, reportRows, csvRows, extractPdfText, digits, num, parser, find, text };
