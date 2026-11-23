(() => {
    const el = id => document.getElementById(id);
    const state = { companies:[],periods:[],pending:[],tab:'xmls',request:0 };
    const company = el('companySelect'), year = el('companyYear'), month = el('companyMonth');
    const status = el('companyStatus'), content = el('companyContent');
    const monthName = period => new Date(period+'-01T12:00:00Z').toLocaleDateString('pt-BR',{month:'long',timeZone:'UTC'});
    function options(select, entries) {
        const previous = select.value;
        select.replaceChildren(...entries.map(([value,label])=>new Option(label,value)));
        if (entries.some(([value])=>value===previous)) select.value = previous;
        select.disabled = !entries.length;
    }
    async function request(url, options) {
        const response = await fetch(url,{cache:"no-store",...options});
        const data = await response.json();
        if (!response.ok) throw Error(data.error || 'Não foi possível concluir a operação.');
        return data;
    }
    const when = date => new Date(date).toLocaleString('pt-BR');
    const originalUnavailable = '<span class="company-file-unavailable">Original indisponível</span>';
    function emission(value) {
        const parts = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}:\d{2}))?/.exec(value || '');
        if (!parts) return value || '—';
        const [,year,month,day,time] = parts;
        return day+'/'+month+'/'+year+(time ? ' · '+time : '');
    }
    function download(type,key) {
        return '<a href="/api/empresa-arquivo/'+type+'/'+encodeURIComponent(key)+'" download>Baixar</a>';
    }
    function table(headings, rows) {
        if (!rows.length) return '<p>Nenhum registro neste período.</p>';
        return '<table><thead><tr>'+headings.map(h=>'<th scope="col">'+h+'</th>').join('')+
            '</tr></thead><tbody>'+rows.map(cells=>'<tr>'+cells.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
    }
    function render() {
        for (const button of document.querySelectorAll('[data-company-tab]'))
            button.setAttribute('aria-pressed',String(button.dataset.companyTab===state.tab));
        const data = state.view;
        if (!data) return;
        el('companyCounts').textContent = [[data.xmls.length,'XML','XMLs'],[data.reports.length,'relatório','relatórios'],[data.history.length,'validação','validações']]
            .map(([count,singular,plural])=>count.toLocaleString('pt-BR')+' '+(count===1?singular:plural)).join(' · ');
        if (state.tab === 'xmls') content.innerHTML = table(['NF / série','Emissão','Situação','Arquivo'],
            data.xmls.map(x=>[esc(x.numero+' / '+x.serie),esc(emission(x.emissao)),esc(x.situacao),x.available?download('xml',x.hash):originalUnavailable]));
        if (state.tab === 'reports') content.innerHTML = table(['Relatório','Validação','Arquivo'],
            data.reports.map(x=>[esc(x.arquivo),esc(when(x.data)),x.available?download('relatorio',x.id):originalUnavailable]));
        if (state.tab === 'history') content.innerHTML = table(['Validado em','Relatório','Ação'],
            data.history.map(x=>[esc(when(x.data)),esc(x.relatorio || 'Sem relatório'),
                '<button type="button" class="outline" data-id="'+esc(x.id)+'">Abrir validação original</button>']));
    }
    async function openPeriod() {
        const token = ++state.request;
        state.view = null;
        el('companyCounts').textContent = '';
        if (!company.value || !month.value) {
            el('companyPeriod').textContent = 'Nenhum período identificado.';
            content.replaceChildren();
            return;
        }
        el('companyPeriod').textContent = company.options[company.selectedIndex].text+' · '+monthName(month.value)+' de '+year.value;
        content.textContent = 'Carregando período...';
        try {
            const result = await request('/api/empresas/'+company.value+'/'+month.value);
            if (token !== state.request) return;
            state.view = result;
            render();
        } catch(error) { if (token===state.request) content.textContent = error.message; }
    }
    function months() {
        options(month,state.periods.filter(x=>x.cnpj===company.value && x.period.startsWith(year.value+'-'))
            .map(x=>x.period).sort().map(x=>[x,monthName(x)]));
        return openPeriod();
    }
    function years() {
        const values = [...new Set(state.periods.filter(x=>x.cnpj===company.value).map(x=>x.period.slice(0,4)))].sort().reverse();
        options(year,values.map(x=>[x,x]));
        return months();
    }
    function pending() {
        const root = el('companyPending');
        const drafts = new Map([...root.querySelectorAll('details[data-id]')].map(card =>
            [card.dataset.id,{open:card.open,selected:[...card.querySelector('select').selectedOptions].map(o=>o.value)}]));
        root.replaceChildren();
        el('companyPendingCount').textContent = state.pending.length.toLocaleString('pt-BR');
        if (!state.pending.length) { root.textContent = 'Nenhum relatório a classificar.'; return; }
        const periods = state.periods.map(x=>[x.cnpj+':'+x.period,
            (state.companies.find(c=>c.cnpj===x.cnpj)?.name || x.cnpj)+' · '+x.cnpj+' · '+x.period]);
        for (const report of state.pending) {
            const card = document.createElement('details');
            card.className = 'company-report-card';
            card.dataset.id = report.id;
            const draft = drafts.get(report.id);
            card.open = Boolean(draft?.open);
            const summary = document.createElement('summary');
            const title = document.createElement('strong');
            title.textContent = report.arquivo;
            const date = document.createElement('small');
            date.textContent = when(report.data);
            summary.append(title,date);
            const form = document.createElement('form');
            const label = document.createElement('label');
            label.textContent = 'Empresa e período';
            const select = document.createElement('select');
            select.multiple = true;
            select.required = true;
            options(select,periods);
            for (const option of select.options) option.selected = Boolean(draft?.selected.includes(option.value));
            label.append(select);
            const button = document.createElement('button');
            button.className = 'outline';
            button.textContent = 'Confirmar vínculo';
            button.disabled = !select.selectedOptions.length;
            select.onchange = () => { button.disabled = !select.selectedOptions.length; };
            const actions = document.createElement('div');
            actions.className = 'company-report-actions';
            actions.append(button);
            if (report.available) actions.insertAdjacentHTML('beforeend',download('relatorio',report.id));
            form.append(label,actions);
            card.append(summary,form);
            form.onsubmit = async event => {
                event.preventDefault();
                button.disabled = true;
                try {
                    await request('/api/empresas/relatorio/'+encodeURIComponent(report.id),{
                        method:'POST',headers:{'Content-Type':'application/json'},
                        body:JSON.stringify({periodos:[...select.selectedOptions].map(option=>option.value)})
                    });
                    await load();
                    status.textContent = 'Vínculo confirmado.';
                } catch(error) { status.textContent = error.message; button.disabled = false; }
            };
            root.append(card);
        }
    }
    let loading;
    async function fetchCompanies() {
        status.textContent = 'Carregando empresas...';
        try {
            Object.assign(state,await request('/api/empresas'));
            options(company,state.companies.map(x=>[x.cnpj,x.name+' · '+x.cnpj]));
            pending();
            await years();
            status.textContent = '';
        } catch(error) { status.textContent = error.message; }
    }
    function load() {
        if (!loading) loading = fetchCompanies().finally(()=>{ loading = null; });
        return loading;
    }
    company.onchange = years; year.onchange = months; month.onchange = openPeriod;
    for (const button of document.querySelectorAll('[data-company-tab]')) button.onclick = () => {state.tab=button.dataset.companyTab;render();};
    content.onclick = event => { const button=event.target.closest('button[data-id]'); if (button) openArchivedValidation(button); };
    window.nexfisLoadCompanies = load;
    el('companyRefresh').onclick = event => refreshButton(event.currentTarget,load);
})();
