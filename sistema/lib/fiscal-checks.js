'use strict';

function checkDigit(value, weights) {
    let sum = 0;
    for (let i = 0; i < value.length; i++) sum += Number(value[i]) * weights(i);
    const remainder = sum % 11;
    return remainder < 2 ? 0 : 11 - remainder;
}

function validCnpj(value) {
    if (!/^\d{14}$/.test(value) || /^(\d)\1+$/.test(value)) return false;
    return [12, 13].every(
        length =>
            checkDigit(value.slice(0, length), i => 2 + ((length - i - 1) % 8)) === Number(value[length])
    );
}

function fiscalWarnings({ key, ide, issuer, protocol, total, number }) {
    const warnings = [];
    if (issuer && !validCnpj(issuer)) warnings.push('CNPJ do emitente inválido.');
    if (!/^\d{44}$/.test(key) || checkDigit(key.slice(0, 43), i => 2 + ((42 - i) % 8)) !== Number(key[43])) {
        warnings.push('Chave de acesso inválida ou com dígito verificador incorreto.');
    } else {
        const emission = /^(\d{4})-(\d{2})/.exec(ide.dhEmi || ide.dEmi || '');
        const parts = [
            [ide.cUF, key.slice(0, 2)],
            [emission && emission[1].slice(-2) + emission[2], key.slice(2, 6)],
            [issuer, key.slice(6, 20)],
            [ide.mod, key.slice(20, 22)],
            [ide.serie, key.slice(22, 25)],
            [ide.nNF, key.slice(25, 34)],
        ];
        if (
            parts.some(([a, b]) => a && String(a).replace(/^0+/, '') !== b.replace(/^0+/, '')) ||
            (protocol.chNFe && protocol.chNFe !== key)
        )
            warnings.push('Chave de acesso incompatível com os dados do XML.');
    }
    if (ide.tpAmb && protocol.tpAmb && ide.tpAmb !== protocol.tpAmb)
        warnings.push('Ambiente do documento difere do ambiente do protocolo.');
    if (total.vNF != null && total.vProd != null) {
        const cents = field => Math.round(number(total[field]) * 100);
        const plus = [
            'vProd',
            'vFrete',
            'vSeg',
            'vOutro',
            'vST',
            'vFCPST',
            'vII',
            'vIPI',
            'vIPIDevol',
            'vServ',
        ];
        const calculated =
            plus.reduce((sum, field) => sum + cents(field), 0) - cents('vDesc') - cents('vICMSDeson');
        if (Math.abs(calculated - cents('vNF')) > 1)
            warnings.push(
                'vNF difere da soma dos componentes usuais. Confira as exceções aplicáveis à operação.'
            );
    }
    return warnings;
}

function numberingGaps(documents, events) {
    const groups = new Map();
    const groupKey = d => [d.cnpj, d.modelo, Number(d.serie), d.ano, d.ambiente].join('/');
    const ranges = new Map();
    for (const e of events) {
        if (
            e.tipo !== 'inutilizacao' ||
            !e.confirmado ||
            !/^\d{14}$/.test(e.cnpj) ||
            !['55', '65'].includes(e.modelo) ||
            !/^\d{2}$/.test(e.ano) ||
            !/^\d+$/.test(e.serie) ||
            !['1', '2'].includes(e.ambiente)
        )
            continue;
        const key = groupKey(e),
            first = Number(e.inicio),
            last = Number(e.fim);
        if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 1 || last < first)
            continue;
        if (!ranges.has(key)) ranges.set(key, []);
        ranges.get(key).push([first, last]);
    }
    for (const d of documents) {
        const ano = /^\d{2}(\d{2})-/.exec(d.emissao)?.[1];
        const numero = Number(d.numero);
        if (
            !ano ||
            !/^\d{14}$/.test(d.cnpj) ||
            !/^\d+$/.test(d.serie) ||
            !['1', '2'].includes(d.ambiente) ||
            !Number.isSafeInteger(numero) ||
            numero < 1
        )
            continue;
        const key = groupKey({ ...d, ano });
        if (!groups.has(key)) groups.set(key, new Set());
        groups.get(key).add(numero);
    }
    const result = [];
    for (const [key, values] of groups) {
        const numbers = [...values].sort((a, b) => a - b);
        const covered = (ranges.get(key) || []).sort((a, b) => a[0] - b[0]);
        const [cnpj, modelo, serie, ano, ambiente] = key.split('/');
        const emit = (inicio, fim) =>
            result.push({ tipo: 'lacuna', cnpj, modelo, serie, ano, ambiente, inicio, fim });
        let index = 0;
        for (let i = 1; i < numbers.length; i++) {
            let first = numbers[i - 1] + 1;
            const last = numbers[i] - 1;
            while (index < covered.length && covered[index][1] < first) index++;
            while (index < covered.length && covered[index][0] <= last && first <= last) {
                const [start, end] = covered[index];
                if (start > first) emit(first, start - 1);
                first = Math.max(first, end + 1);
                if (end > last) break;
                index++;
            }
            if (first <= last) emit(first, last);
        }
    }
    return result;
}
// Avisos que indicam documento adulterado, digitado errado ou de outro ambiente: a nota vai para
// "Conferir" mesmo que o valor bata com o relatório. O aviso de vNF fica só como observação,
// porque há operações legítimas com outros componentes no total.
const INTEGRITY_WARNINGS = [
    'CNPJ do emitente inválido',
    'Chave de acesso inválida',
    'Chave de acesso incompatível',
    'Ambiente do documento difere',
];
const integrityWarnings = warnings =>
    (warnings || []).filter(w => INTEGRITY_WARNINGS.some(prefix => w.startsWith(prefix)));

module.exports = { fiscalWarnings, numberingGaps, integrityWarnings };
