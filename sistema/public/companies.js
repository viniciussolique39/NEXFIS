(() => {
    const el = id => document.getElementById(id);
    const state = { companies: [], periods: [], pending: [], tab: 'xmls', request: 0 };
    const tree = el('companyTree'),
        search = el('companySearch');
    const pendingNav = el('companyPendingNav');
    const details = el('companyDetails'),
        detailsToggle = el('companyDetailsToggle');
    let selection,
        showingPending = false;
    const status = el('companyStatus'),
        content = el('companyContent');
    const monthName = period =>
        new Date(period + '-01T12:00:00Z').toLocaleDateString('pt-BR', { month: 'long', timeZone: 'UTC' });
    function options(select, entries) {
        const previous = select.value;
        select.replaceChildren(...entries.map(([value, label]) => new Option(label, value)));
        if (entries.some(([value]) => value === previous)) select.value = previous;
        select.disabled = !entries.length;
    }
    async function request(url, options) {
        const response = await fetch(url, { cache: 'no-store', ...options });
        const data = await response.json();
        if (!response.ok) throw Error(data.error || 'Não foi possível concluir a operação.');
        return data;
    }
    const when = date => new Date(date).toLocaleString('pt-BR');
    const number = value => Number(value || 0).toLocaleString('pt-BR');
    const formatCnpj = value =>
        /^\d{14}$/.test(value || '')
            ? value.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
            : value || '';
    const STATUS_TONES = { AUTORIZADA: 'good', CANCELADA: 'neutral', DENEGADA: 'critical' };
    const badge = (text, tone) => '<span class="co-pill" data-tone="' + tone + '">' + esc(text) + '</span>';
    // Meses com milhares de notas: a tabela mostra 500 linhas por vez.
    const ROW_PAGE = 500;
    let visibleRows = ROW_PAGE;
    const originalUnavailable = '<span class="company-file-unavailable">Original indisponível</span>';
    function emission(value) {
        const parts = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}:\d{2}))?/.exec(value || '');
        if (!parts) return value || '—';
        const [, year, month, day, time] = parts;
        return day + '/' + month + '/' + year + (time ? ' · ' + time : '');
    }
    function download(type, key) {
        return (
            '<a class="co-download" href="/api/empresa-arquivo/' +
            type +
            '/' +
            encodeURIComponent(key) +
            '" download>Baixar</a>'
        );
    }
    function table(headings, rows) {
        if (!rows.length) return '<p class="co-empty">Nada encontrado neste mês.</p>';
        return (
            '<table><thead><tr>' +
            headings.map(h => '<th scope="col">' + h + '</th>').join('') +
            '</tr></thead><tbody>' +
            rows
                .map(cells => '<tr>' + cells.map(cell => '<td>' + cell + '</td>').join('') + '</tr>')
                .join('') +
            '</tbody></table>'
        );
    }
    const headings = {
        xmls: ['NF / série', 'Emissão', 'Situação', 'Arquivo'],
        reports: ['Relatório', 'Validação', 'Arquivo'],
        history: ['Validado em', 'Relatório', 'Situação no mês', 'Ações'],
    };
    function setDetails(open) {
        details.hidden = !open;
        detailsToggle.setAttribute('aria-expanded', String(open));
        detailsToggle.textContent = open ? 'Ocultar detalhes' : 'Mais detalhes';
        if (open) render();
        else content.replaceChildren();
    }
    function render(keepPage) {
        if (keepPage !== true) visibleRows = ROW_PAGE;
        for (const button of document.querySelectorAll('[data-company-tab]'))
            button.setAttribute('aria-pressed', String(button.dataset.companyTab === state.tab));
        const data = state.view;
        for (const counter of document.querySelectorAll('[data-count]'))
            counter.textContent = data ? number(data[counter.dataset.count].length) : '';
        search.placeholder =
            state.tab === 'xmls' ? 'Buscar por número ou chave de acesso' : 'Buscar pelo nome do relatório';
        search.setAttribute('aria-label', search.placeholder);
        if (!data) return;
        const term = search.value.trim().toLocaleLowerCase('pt-BR');
        const rows = data[state.tab].filter(row =>
            (state.tab === 'xmls'
                ? [row.numero, row.serie, row.chave, row.arquivo]
                : [row.arquivo, row.relatorio]
            ).some(value =>
                String(value || '')
                    .toLocaleLowerCase('pt-BR')
                    .includes(term)
            )
        );
        const total = data[state.tab].length;
        const shown = Math.min(rows.length, visibleRows);
        const noun = { xmls: 'XMLs', reports: 'relatórios', history: 'validações' }[state.tab];
        el('companyCounts').innerHTML = !total
            ? ''
            : (rows.length < total
                  ? `${number(rows.length)} de ${number(total)} ${noun} encontrados`
                  : `${number(total)} ${noun}`) +
              (shown < rows.length
                  ? ` · mostrando ${number(shown)} <button type="button" class="outline" data-show-more>Mostrar mais ${number(Math.min(ROW_PAGE, rows.length - shown))}</button>`
                  : '');
        rows.splice(visibleRows);
        if (details.hidden) return;
        if (state.tab === 'xmls')
            content.innerHTML = table(
                headings.xmls,
                rows.map(x => [
                    esc(x.numero + ' / ' + x.serie),
                    esc(emission(x.emissao)),
                    badge(x.situacao || '—', STATUS_TONES[x.situacao] || 'neutral'),
                    x.available ? download('xml', x.hash) : originalUnavailable,
                ])
            );
        if (state.tab === 'reports')
            content.innerHTML = table(
                headings.reports,
                rows.map(x => [
                    esc(x.arquivo),
                    esc(when(x.data)),
                    x.available ? download('relatorio', x.id) : originalUnavailable,
                ])
            );
        if (state.tab === 'history')
            content.innerHTML = table(
                headings.history,
                rows.map(x => [
                    esc(when(x.data)),
                    esc(x.relatorio || 'Sem relatório'),
                    x.issues
                        ? badge(number(x.issues) + ' para revisar', 'warning')
                        : x.conciliado
                          ? badge('Sem pendências', 'good')
                          : badge('Sem relatório', 'info'),
                    '<div class="competencia-actions"><button type="button" class="outline" data-id="' +
                        esc(x.id) +
                        '">Abrir resultados</button>' +
                        '<button type="button" class="outline competencia-reprocess" data-reprocess="' +
                        esc(x.id) +
                        '">Reprocessar' +
                        (x.replayable ? '' : ' com arquivos') +
                        '</button></div>',
                ])
            );
    }
    function renderOverview(data) {
        const panel = el('companyOverview');
        const seen = new Set();
        const current = data.history.filter(row => {
            const batch = row.lote || row.id;
            if (seen.has(batch)) return false;
            seen.add(batch);
            return true;
        });
        const review = current.filter(row => row.issues > 0).length;
        const relevant = data.pending || [];
        const tile = (label, value, tone, note, action) =>
            '<div class="co-tile" data-tone="' +
            (value ? tone : 'good') +
            '"><span class="co-tile-label"><span class="co-dot" aria-hidden="true"></span>' +
            label +
            '</span><strong>' +
            number(value) +
            '</strong><small>' +
            note +
            '</small>' +
            (action || '') +
            '</div>';
        panel.innerHTML =
            tile(
                'Lotes validados',
                current.length,
                'info',
                current.length === 1 ? 'conferência neste mês' : 'conferências neste mês'
            ) +
            tile(
                'Lotes com pendências',
                review,
                'warning',
                review ? 'têm notas para revisar' : 'nenhum lote com pendência',
                review ? '<button type="button" class="outline" data-open-lots>Ver validações</button>' : ''
            ) +
            tile(
                'Relatórios sem vínculo',
                relevant.length,
                'warning',
                relevant.length ? 'precisam ser classificados' : 'todos classificados',
                relevant.length
                    ? '<button type="button" class="outline" data-open-pending>Classificar</button>'
                    : ''
            );
        panel.hidden = false;
    }
    function folder(label, key, open, detail) {
        const group = document.createElement('details');
        group.dataset.folder = key;
        group.open = open;
        const summary = document.createElement('summary');
        const name = document.createElement('span');
        name.className = 'co-folder-name';
        name.textContent = label;
        summary.append(name);
        if (detail) {
            const small = document.createElement('small');
            small.textContent = detail;
            summary.append(small);
        }
        group.append(summary);
        return group;
    }
    function highlight() {
        for (const button of tree.querySelectorAll('button[data-period]')) {
            if (
                !showingPending &&
                button.dataset.cnpj === selection?.cnpj &&
                button.dataset.period === selection.period
            )
                button.setAttribute('aria-current', 'true');
            else button.removeAttribute('aria-current');
        }
    }
    function renderTree() {
        const opened = new Set(
            [...tree.querySelectorAll('details[open]')].map(group => group.dataset.folder)
        );
        tree.replaceChildren();
        for (const company of state.companies) {
            const periods = state.periods
                .filter(x => x.cnpj === company.cnpj)
                .map(x => x.period)
                .sort()
                .reverse();
            const group = folder(
                company.name,
                company.cnpj,
                opened.has(company.cnpj),
                formatCnpj(company.cnpj)
            );
            group.className = 'co-company';
            const years = [...new Set(periods.map(period => period.slice(0, 4)))];
            for (const year of years) {
                const key = company.cnpj + ':' + year;
                const yearGroup = folder(year, key, opened.has(key) || years.length === 1);
                yearGroup.className = 'co-year';
                for (const period of periods.filter(value => value.startsWith(year + '-'))) {
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.className = 'co-month';
                    button.dataset.cnpj = company.cnpj;
                    button.dataset.period = period;
                    button.textContent = monthName(period);
                    yearGroup.append(button);
                }
                group.append(yearGroup);
            }
            tree.append(group);
        }
        if (!state.companies.length)
            tree.innerHTML =
                '<p class="co-tree-empty">Nenhuma empresa ainda. Elas aparecem aqui depois da primeira validação.</p>';
        highlight();
    }
    function switchView(pendingView) {
        showingPending = pendingView;
        el('companyPendingView').hidden = !pendingView;
        el('companyPeriodView').hidden = pendingView;
        if (pendingView) pendingNav.setAttribute('aria-current', 'true');
        else pendingNav.removeAttribute('aria-current');
        highlight();
    }
    async function openPeriod() {
        const token = ++state.request;
        state.view = null;
        detailsToggle.disabled = true;
        content.replaceChildren();
        el('companyOverview').hidden = true;
        el('companyCounts').textContent = '';
        el('companyPeriodControls').hidden = !selection;
        if (!selection) {
            el('companyBreadcrumb').textContent = '';
            el('companyCnpj').textContent = '';
            el('companyPeriod').textContent = 'Escolha uma empresa e um mês';
            el('companyCnpj').textContent =
                'As notas ficam organizadas pelo CNPJ do emitente e pelo mês de emissão. Abra uma empresa na lista e escolha o mês.';
            setDetails(false);
            content.replaceChildren();
            return;
        }
        const { cnpj, period } = selection;
        const company = state.companies.find(x => x.cnpj === cnpj);
        const month = monthName(period);
        el('companyBreadcrumb').textContent = company?.name || formatCnpj(cnpj);
        el('companyPeriod').textContent =
            month.charAt(0).toUpperCase() + month.slice(1) + ' de ' + period.slice(0, 4);
        el('companyCnpj').textContent = 'CNPJ ' + formatCnpj(cnpj);
        status.textContent = 'Carregando período...';
        try {
            const data = await request(
                '/api/empresas/' + encodeURIComponent(cnpj) + '/' + encodeURIComponent(period)
            );
            if (token !== state.request) return;
            state.view = data;
            detailsToggle.disabled = false;
            status.textContent = '';
            renderOverview(data);
            setDetails(true);
        } catch (error) {
            if (token === state.request) status.textContent = error.message;
        }
    }
    function pending(reports = state.pending) {
        const root = el('companyPending');
        const drafts = new Map(
            [...root.querySelectorAll('details[data-id]')].map(card => [
                card.dataset.id,
                {
                    open: card.open,
                    selected: [...card.querySelectorAll('[data-link]')].map(o => o.dataset.link),
                },
            ])
        );
        root.replaceChildren();
        el('companyPendingCount').textContent = state.pending.length ? number(state.pending.length) : '';
        pendingNav.classList.toggle('has-pending', state.pending.length > 0);
        if (!reports.length) {
            root.innerHTML = '<p class="co-empty">Nenhum relatório a classificar. Tudo em ordem.</p>';
            return;
        }
        const known = new Map(
            state.periods.map(({ cnpj, period }) => [
                cnpj + ':' + period,
                (state.companies.find(company => company.cnpj === cnpj)?.name || cnpj) +
                    ' · ' +
                    monthName(period) +
                    ' de ' +
                    period.slice(0, 4),
            ])
        );
        for (const report of reports) {
            const card = document.createElement('details');
            card.className = 'company-report-card';
            card.dataset.id = report.id;
            const draft = drafts.get(report.id);
            card.open = draft ? Boolean(draft.open) : reports.length <= 3;
            const summary = document.createElement('summary');
            const title = document.createElement('strong');
            title.textContent = report.arquivo;
            const date = document.createElement('small');
            date.textContent = when(report.data);
            summary.append(title, date);
            const form = document.createElement('form');
            const fields = document.createElement('div');
            fields.className = 'company-link-fields';
            const company = document.createElement('select');
            const period = document.createElement('select');
            options(company, [['', 'Selecione'], ...state.companies.map(item => [item.cnpj, item.name])]);
            for (const option of company.options) option.title = option.value;
            const chosen = new Set((draft?.selected || []).filter(value => known.has(value)));
            const list = document.createElement('ul');
            list.className = 'company-link-list';
            const add = document.createElement('button');
            add.type = 'button';
            add.className = 'outline';
            add.textContent = '+ Adicionar mês';
            const button = document.createElement('button');
            button.className = 'primary company-confirm-link';
            button.textContent = 'Confirmar vínculo';
            function updateChoices() {
                options(period, [
                    ['', 'Selecione'],
                    ...state.periods
                        .filter(item => item.cnpj === company.value)
                        .map(item => [
                            item.period,
                            monthName(item.period) + ' de ' + item.period.slice(0, 4),
                        ]),
                ]);
                period.disabled = !company.value;
                add.disabled = !period.value || chosen.has(company.value + ':' + period.value);
            }
            function updateList() {
                list.replaceChildren();
                for (const value of chosen) {
                    const li = document.createElement('li');
                    li.dataset.link = value;
                    li.textContent = known.get(value);
                    const remove = document.createElement('button');
                    remove.type = 'button';
                    remove.className = 'co-chip-remove';
                    remove.textContent = '×';
                    remove.setAttribute('aria-label', 'Remover ' + known.get(value));
                    remove.onclick = () => {
                        chosen.delete(value);
                        updateList();
                    };
                    li.append(remove);
                    list.append(li);
                }
                list.hidden = !chosen.size;
                button.disabled = !chosen.size;
                add.disabled = !period.value || chosen.has(company.value + ':' + period.value);
            }
            for (const [text, select] of [
                ['Empresa', company],
                ['Mês', period],
            ]) {
                const label = document.createElement('label');
                label.textContent = text;
                label.append(select);
                fields.append(label);
            }
            company.onchange = updateChoices;
            period.onchange = () => {
                add.disabled = !period.value || chosen.has(company.value + ':' + period.value);
            };
            add.onclick = () => {
                if (known.has(company.value + ':' + period.value))
                    chosen.add(company.value + ':' + period.value);
                updateList();
            };
            fields.append(add);
            const actions = document.createElement('div');
            actions.className = 'company-report-actions';
            actions.append(button);
            if (report.available)
                actions.insertAdjacentHTML(
                    'afterbegin',
                    download('relatorio', report.id).replace('>Baixar<', '>Baixar relatório<')
                );
            form.append(fields, list, actions);
            card.append(summary, form);
            updateChoices();
            updateList();
            form.onsubmit = async event => {
                event.preventDefault();
                button.disabled = true;
                try {
                    await request('/api/empresas/relatorio/' + encodeURIComponent(report.id), {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ periodos: [...chosen] }),
                    });
                    await load();
                    status.textContent = 'Vínculo confirmado.';
                } catch (error) {
                    status.textContent = error.message;
                    button.disabled = false;
                }
            };
            root.append(card);
        }
    }
    let loading;
    async function fetchCompanies() {
        status.textContent = 'Carregando empresas...';
        try {
            Object.assign(state, await request('/api/empresas'));
            if (!state.periods.some(x => x.cnpj === selection?.cnpj && x.period === selection.period))
                selection = undefined;
            renderTree();
            pending();
            status.textContent = '';
            await openPeriod();
        } catch (error) {
            status.textContent = error.message;
        }
    }
    function load() {
        if (!loading)
            loading = fetchCompanies().finally(() => {
                loading = null;
            });
        return loading;
    }
    tree.onclick = event => {
        const button = event.target.closest('button[data-period]');
        if (!button) return;
        selection = { cnpj: button.dataset.cnpj, period: button.dataset.period };
        state.tab = 'xmls';
        search.value = '';
        switchView(false);
        openPeriod();
    };
    pendingNav.onclick = () => {
        pending();
        switchView(true);
    };
    el('companyOverview').onclick = event => {
        if (event.target.closest('[data-open-pending]')) {
            pending(state.view.pending);
            switchView(true);
        }
        if (event.target.closest('[data-open-lots]')) {
            state.tab = 'history';
            search.value = '';
            setDetails(true);
        }
    };
    detailsToggle.onclick = () => setDetails(details.hidden);
    search.oninput = render;
    for (const button of document.querySelectorAll('[data-company-tab]'))
        button.onclick = () => {
            state.tab = button.dataset.companyTab;
            search.value = '';
            render();
        };
    el('companyCounts').onclick = event => {
        if (!event.target.closest('[data-show-more]')) return;
        visibleRows += ROW_PAGE;
        render(true);
    };
    content.onclick = async event => {
        const open = event.target.closest('button[data-id]');
        if (open) return openArchivedValidation(open);
        const button = event.target.closest('button[data-reprocess]');
        if (!button || button.disabled) return;
        const row = state.view?.history.find(item => item.id === button.dataset.reprocess);
        if (!row) return;
        if (!row.replayable) return prepareLegacyReprocess(row.id);
        const original = button.textContent;
        button.disabled = true;
        button.textContent = 'Reprocessando…';
        status.textContent = 'Reprocessando o lote arquivado…';
        try {
            const result = await request('/api/history/' + encodeURIComponent(row.id) + '/reprocess', {
                method: 'POST',
            });
            await refreshArchivedValidation(result.id, true);
            status.textContent = '';
            page('validacao');
        } catch (error) {
            status.textContent = error.message;
        } finally {
            button.disabled = false;
            button.textContent = original;
        }
    };
    window.nexfisOpenCompanies = () => {
        selection = undefined;
        state.tab = 'xmls';
        search.value = '';
        tree.querySelectorAll('details[open]').forEach(folder => {
            folder.open = false;
        });
        switchView(false);
        openPeriod();
        return load();
    };
    window.nexfisLoadCompanies = load;
    el('companyRefresh').onclick = event => refreshButton(event.currentTarget, load);
})();
