'use strict';
// Datas no fuso horário do computador onde o NEXFIS está instalado,
// o mesmo usado pela interface ao exibir o histórico.

const pad = value => String(value).padStart(2, '0');

function parse(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

/** Dia local no formato AAAA-MM-DD, ou '' para datas inválidas. */
function localDay(value) {
    const date = parse(value);
    if (!date) return '';
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Data e hora local para nomes de arquivo: AAAA-MM-DD_HHMMSS. */
function localStamp(value) {
    const date = parse(value);
    if (!date) return null;
    return `${localDay(date)}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/** Data e hora local por extenso em português, ou null para datas inválidas. */
function localDateTimeBR(value) {
    const date = parse(value);
    return date ? date.toLocaleString('pt-BR') : null;
}

module.exports = { localDay, localStamp, localDateTimeBR };
