// Pesquisa paginada, exportação e filtros de documentos salvos (6.2).
(() => {
    const el = id => document.getElementById(id);
    const escape = s =>
        String(s ?? '').replace(
            /[&<>"']/g,
            c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
        );
    let offset = 0,
        total = 0,
        query = '',
        date = '',
        limit = 25;
    async function search() {
        const params = new URLSearchParams({ q: query, date, offset, limit });
        const response = await fetch('/api/search/history?' + params);
        if (!response.ok) throw Error('Não foi possível pesquisar o histórico.');
        const data = await response.json();
        total = data.total;
        el('historyBody').innerHTML =
            data.items
                .map(x => {
                    const r = x.resumo || {};
                    const dateLabel = new Date(x.data).toLocaleString('pt-BR', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                    });
                    const name = x.relatorio || 'Sem relatório';
                    const totalXml = Number(r.total) || 0;
                    const summary = `XMLs: ${totalXml} · Validados: ${r.conciliacaoRealizada !== true ? 'sem conciliação' : Number(r.conformesConciliados ?? r.ok) || 0} · Faltantes: ${Number(r.faltantes) || 0} · Divergentes: ${Number(r.divergentes) || 0} · Erros: ${Number(r.erros) || 0}`;
                    return `<article class="history-entry"><div class="history-entry-info"><div class="history-entry-title" title="${escape(name)}">${escape(name)}</div><div class="history-entry-meta">${escape(dateLabel)} · ${totalXml} XMLs</div><div class="history-entry-detail">${escape(summary)}</div></div><div class="history-entry-actions"><label><input type="checkbox" data-compare-validation="${escape(x.id)}" data-label="${escape(dateLabel)}" aria-label="Selecionar validação de ${escape(dateLabel)} para comparar"> Comparar</label><button class="outline history-open" data-id="${escape(x.id)}" type="button">Visualizar</button><button class="outline v62-documents" data-id="${escape(x.id)}" type="button">Documentos</button></div></article>`;
                })
                .join('') || '<div class="history-empty">Nenhum registro encontrado.</div>';
        updateHistoryComparison();
        el('v62HistoryTotal').textContent = `${total} ${total === 1 ? 'registro' : 'registros'}`;
        el('v62HistoryCount').textContent =
            `${total ? offset + 1 : 0}–${Math.min(total, offset + data.items.length)} de ${total}`;
        el('v62HistoryPrev').disabled = offset === 0;
        el('v62HistoryNext').disabled = offset + limit >= total;
    }
    async function openDocuments(id) {
        const old = el('v62DocumentModal');
        if (old) old.remove();
        const dialog = document.createElement('dialog');
        dialog.id = 'v62DocumentModal';
        dialog.className = 'v62-modal';
        dialog.innerHTML = `<div class="v2-modal-header"><h2>Documentos da auditoria</h2><button id="v62Close" class="outline v2-modal-close" type="button" aria-label="Fechar documentos" title="Fechar">&times;</button></div><div class="v62-search"><input id="v62DocQuery" type="search" placeholder="Chave, número, emitente ou série"><select id="v62DocStatus"><option value="">Todos os resultados</option><option value="VALIDADO">Validado</option><option value="FALTANTE">Faltante</option><option value="DIVERGENTE">Divergente</option><option value="CONFERIR">Conferir</option><option value="CANCELADA">Cancelada</option></select><button id="v62DocFilter" class="outline">Filtrar</button></div><div class="v62-search"><a id="v62Csv" download>Exportar CSV</a><a id="v62Xlsx" download>Exportar Excel</a><a id="v62Pdf" download>Exportar PDF analítico</a></div><p id="v62DocCount"></p><div class="v62-scroll"><table><thead><tr><th>Número</th><th>Série</th><th>Chave</th><th>Resultado</th><th>Valor XML</th></tr></thead><tbody id="v62DocBody"></tbody></table></div><div class="v62-search"><button id="v62DocPrev" class="outline">Anterior</button><button id="v62DocNext" class="outline">Próxima</button></div>`;
        document.body.append(dialog);
        dialog.showModal();
        let docOffset = 0,
            docTotal = 0;
        const size = 50;
        async function refresh() {
            const filter = new URLSearchParams({
                search: el('v62DocQuery').value,
                status: el('v62DocStatus').value,
            });
            const params = new URLSearchParams(filter);
            params.set('offset', docOffset);
            params.set('limit', size);
            const r = await fetch(`/api/history/${encodeURIComponent(id)}/documents?` + params);
            if (!r.ok) throw Error('Falha ao carregar documentos');
            const d = await r.json();
            docTotal = d.total;
            el('v62DocBody').innerHTML =
                d.items
                    .map(
                        x =>
                            `<tr><td>${escape(x.numero)}</td><td>${escape(x.serie)}</td><td>${escape(x.chave)}</td><td>${escape(x.conciliacao?.realizada === false ? 'XML processado — sem conciliação' : x.status)}</td><td>${escape(fmt(x.valor))}</td></tr>`
                    )
                    .join('') || '<tr><td colspan="5">Nenhum documento</td></tr>';
            el('v62DocCount').textContent =
                `${docTotal} documento(s) · Conciliação ${d.reportProcessed ? 'processada' : 'não realizada'}`;
            el('v62DocPrev').disabled = docOffset === 0;
            el('v62DocNext').disabled = docOffset + size >= docTotal;
            el('v62Csv').href = `/api/history/${encodeURIComponent(id)}/export.csv?` + filter;
            el('v62Xlsx').href = `/api/history/${encodeURIComponent(id)}/export.xlsx?` + filter;
            el('v62Pdf').href =
                `/api/history/${encodeURIComponent(id)}/report.pdf?` +
                new URLSearchParams({ ...Object.fromEntries(filter), mode: 'analitico' });
        }
        el('v62Close').onclick = () => dialog.close();
        dialog.addEventListener('click', e => {
            if (e.target === dialog) dialog.close();
        });
        dialog.addEventListener('close', () => dialog.remove());
        el('v62DocFilter').onclick = () => {
            docOffset = 0;
            refresh().catch(e => (el('v62DocCount').textContent = e.message));
        };
        el('v62DocQuery').addEventListener('keydown', e => {
            if (e.key === 'Enter') el('v62DocFilter').click();
        });
        el('v62DocPrev').onclick = () => {
            docOffset = Math.max(0, docOffset - size);
            refresh().catch(e => (el('v62DocCount').textContent = e.message));
        };
        el('v62DocNext').onclick = () => {
            docOffset += size;
            refresh().catch(e => (el('v62DocCount').textContent = e.message));
        };
        await refresh();
    }
    const applyHistoryFilters = () => {
        query = el('v62HistoryQuery').value.trim();
        date = el('v62HistoryDate').value.trim();
        if (date) {
            const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(date);
            if (!match) {
                el('v62HistoryCount').textContent = 'Informe a data no formato DD/MM/AAAA';
                return;
            }
            const [_, dd, mm, yyyy] = match,
                check = new Date(Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd)));
            if (
                check.getUTCDate() !== Number(dd) ||
                check.getUTCMonth() !== Number(mm) - 1 ||
                check.getUTCFullYear() !== Number(yyyy)
            ) {
                el('v62HistoryCount').textContent = 'Informe uma data válida';
                return;
            }
        }
        offset = 0;
        search().catch(e => (el('v62HistoryCount').textContent = e.message));
    };
    el('v62HistoryForm').addEventListener('submit', e => {
        e.preventDefault();
        applyHistoryFilters();
    });
    el('v62HistoryDate').addEventListener('input', e => {
        const d = e.target.value.replace(/\D/g, '').slice(0, 8);
        e.target.value = [d.slice(0, 2), d.slice(2, 4), d.slice(4, 8)].filter(Boolean).join('/');
        if (d.length === 8) {
            const iso = d.slice(4, 8) + '-' + d.slice(2, 4) + '-' + d.slice(0, 2);
            el('v62HistoryCalendar').value = iso;
        } else el('v62HistoryCalendar').value = '';
    });
    el('v62HistoryCalendar').addEventListener('change', e => {
        const v = e.target.value;
        if (v) {
            const [y, m, d] = v.split('-');
            el('v62HistoryDate').value = d + '/' + m + '/' + y;
        } else el('v62HistoryDate').value = '';
        applyHistoryFilters();
    });
    el('v62HistoryDate').addEventListener('keydown', e => {
        if (e.key === 'Enter') applyHistoryFilters();
    });
    el('v62HistoryQuery').addEventListener('keydown', e => {
        if (e.key === 'Enter') applyHistoryFilters();
    });
    const showError = error => (el('v62HistoryCount').textContent = error.message);
    el('v62HistoryPrev').onclick = () => {
        offset = Math.max(0, offset - limit);
        search().catch(showError);
    };
    el('v62HistoryNext').onclick = () => {
        offset += limit;
        search().catch(showError);
    };
    el('historyBody').addEventListener('click', e => {
        const b = e.target.closest('.v62-documents');
        if (b) openDocuments(b.dataset.id).catch(err => alert(err.message));
    });
    window.nexfisLoadHistory = () =>
        search().catch(error => {
            el('v62HistoryCount').textContent = error.message;
        });
})();
