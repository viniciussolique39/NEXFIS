// Indicadores históricos a partir do SQLite.
function cumulativeStats(store) {
    const totals = {
        total: 0,
        ok: 0,
        processadosSemConciliacao: 0,
        faltantes: 0,
        inconsistencias: 0,
        validacoes: 0,
    };
    const history = store.history();
    const counted = new Set();
    for (const record of history) {
        const s = record.resumo || {};
        const batch = s.loteOriginal || record.id;
        if (counted.has(batch)) continue;
        counted.add(batch);
        const positive = v => Math.max(0, Number.isFinite(Number(v)) ? Number(v) : 0);
        totals.total += positive(s.total);
        if (s.conciliacaoRealizada === true) totals.ok += positive(s.conformesConciliados ?? s.ok);
        else totals.processadosSemConciliacao += positive(s.xmlsValidadosSemConciliacao ?? s.ok);
        totals.faltantes += positive(s.faltantes);
        totals.inconsistencias += positive(s.divergentes) + positive(s.conferir) + positive(s.erros);
        totals.validacoes++;
    }
    return totals;
}
module.exports = { cumulativeStats };
