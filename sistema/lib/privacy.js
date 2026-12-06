'use strict';

// Minimização (LGPD art. 6º, III): o CPF do comprador não é necessário para validar a nota.
// Mantém só os dígitos do meio, no padrão usado pelo governo federal (***.456.789-**).
function maskCpf(value) {
    const digits = String(value || '').replace(/\D/g, '');
    if (digits.length !== 11) return value;
    return '***.' + digits.slice(3, 6) + '.' + digits.slice(6, 9) + '-**';
}

module.exports = { maskCpf };
