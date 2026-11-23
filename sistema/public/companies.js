(() => {
    const el = id => document.getElementById(id);
    const state = { companies:[],periods:[],pending:[],tab:'xmls',request:0 };
    const tree = el('companyTree'), search = el('companySearch');
    const pendingNav = el('companyPendingNav');
    let selection, showingPending = false;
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
    const headings = {xmls:['NF / série','Emissão','Situação','Arquivo'],
        reports:['Relatório','Validação','Arquivo'],history:['Validado em','Relatório','Ação']};
    function render() {
        for (const button of document.querySelectorAll('[data-company-tab]'))
            button.setAttribute('aria-pressed',String(button.dataset.companyTab===state.tab));
        const data = state.view;
        search.placeholder = state.tab === 'xmls' ? 'Buscar por número ou chave de acesso' : 'Buscar pelo nome do relatório';
        if (!data) return;
        const term = search.value.trim().toLocaleLowerCase('pt-BR');
        const rows = data[state.tab].filter(row=>(state.tab==='xmls' ? [row.numero,row.serie,row.chave,row.arquivo] : [row.arquivo,row.relatorio])
            .some(value=>String(value || '').toLocaleLowerCase('pt-BR').includes(term)));
        el('companyCounts').textContent = rows.length.toLocaleString('pt-BR')+' de '+data[state.tab].length.toLocaleString('pt-BR')+
            ' · '+data.xmls.length+' XMLs · '+data.reports.length+' relatórios · '+data.history.length+' validações';
        if (state.tab === 'xmls') content.innerHTML = table(headings.xmls,
            rows.map(x=>[esc(x.numero+' / '+x.serie),esc(emission(x.emissao)),esc(x.situacao),x.available?download('xml',x.hash):originalUnavailable]));
        if (state.tab === 'reports') content.innerHTML = table(headings.reports,
            rows.map(x=>[esc(x.arquivo),esc(when(x.data)),x.available?download('relatorio',x.id):originalUnavailable]));
        if (state.tab === 'history') content.innerHTML = table(headings.history,
            rows.map(x=>[esc(when(x.data)),esc(x.relatorio || 'Sem relatório'),
                '<button type="button" class="outline" data-id="'+esc(x.id)+'">Abrir validação original</button>']));
    }
    function folder(label,key,open) {
        const group=document.createElement('details');
        group.dataset.folder=key;
        group.open=open;
        const summary=document.createElement('summary');
        summary.textContent='📁 '+label;
        group.append(summary);
        return group;
    }
    function highlight() {
        for (const button of tree.querySelectorAll('button[data-period]')) {
            if (!showingPending && button.dataset.cnpj===selection?.cnpj && button.dataset.period===selection.period)
                button.setAttribute('aria-current','true');
            else button.removeAttribute('aria-current');
        }
    }
    function renderTree() {
        const opened=new Set([...tree.querySelectorAll('details[open]')].map(group=>group.dataset.folder));
        tree.replaceChildren();
        for (const company of state.companies) {
            const periods=state.periods.filter(x=>x.cnpj===company.cnpj).map(x=>x.period).sort().reverse();
            const group=folder(company.name,company.cnpj,opened.has(company.cnpj)||company.cnpj===selection?.cnpj);
            const years=[...new Set(periods.map(period=>period.slice(0,4)))];
            for (const year of years) {
                const key=company.cnpj+':'+year;
                const yearGroup=folder(year,key,opened.has(key)||(company.cnpj===selection?.cnpj && selection.period.startsWith(year+'-')));
                for (const period of periods.filter(value=>value.startsWith(year+'-'))) {
                    const button=document.createElement('button');
                    button.type='button';
                    button.className='outline';
                    button.dataset.cnpj=company.cnpj;
                    button.dataset.period=period;
                    button.textContent=monthName(period);
                    yearGroup.append(button);
                }
                group.append(yearGroup);
            }
            tree.append(group);
        }
        if (!state.companies.length) tree.textContent='Nenhuma empresa identificada.';
        highlight();
    }
    function switchView(pendingView) {
        showingPending=pendingView;
        el('companyPendingView').hidden=!pendingView;
        el('companyPeriodView').hidden=pendingView;
        if (pendingView) pendingNav.setAttribute('aria-current','true');
        else pendingNav.removeAttribute('aria-current');
        highlight();
    }
    async function openPeriod() {
        const token=++state.request;
        state.view=null;
        el('companyCounts').textContent='';
        el('companyPeriodControls').hidden=!selection;
        if (!selection) {
            el('companyBreadcrumb').textContent='Empresas';
            el('companyCnpj').textContent='';
            el('companyPeriod').textContent='Nenhum período identificado';
            content.replaceChildren();
            return;
        }
        const {cnpj,period}=selection;
        const company=state.companies.find(x=>x.cnpj===cnpj);
        const month=monthName(period);
        el('companyBreadcrumb').textContent=['Empresas',company?.name || cnpj,period.slice(0,4),month].join(' / ');
        el('companyPeriod').textContent=month.charAt(0).toUpperCase()+month.slice(1)+' de '+period.slice(0,4);
        el('companyCnpj').textContent='CNPJ do emitente: '+cnpj;
        content.textContent='Carregando período...';
        try {
            const data=await request('/api/empresas/'+encodeURIComponent(cnpj)+'/'+encodeURIComponent(period));
            if (token!==state.request) return;
            state.view=data;
            render();
        } catch(error) { if (token===state.request) content.textContent=error.message; }
    }
    function pending() {
        const root = el('companyPending');
        const drafts = new Map([...root.querySelectorAll('details[data-id]')].map(card =>
            [card.dataset.id,{open:card.open,selected:[...card.querySelectorAll('[data-link]')].map(o=>o.dataset.link)}]));
        root.replaceChildren();
        el('companyPendingCount').textContent = state.pending.length.toLocaleString('pt-BR');
        if (!state.pending.length) { root.textContent = 'Nenhum relatório a classificar.'; return; }
        const known = new Map(state.periods.map(({cnpj,period})=>[cnpj+':'+period,
            (state.companies.find(company=>company.cnpj===cnpj)?.name || cnpj)+' · '+monthName(period)+' de '+period.slice(0,4)]));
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
            const fields = document.createElement('div');
            fields.className = 'company-link-fields';
            const company = document.createElement('select');
            const period = document.createElement('select');
            options(company,[['','Selecione'],...state.companies.map(item=>[item.cnpj,item.name])]);
            for (const option of company.options) option.title = option.value;
            const chosen = new Set((draft?.selected || []).filter(value=>known.has(value)));
            const list = document.createElement('ul');
            list.className = 'company-link-list';
            const add = document.createElement('button');
            add.type='button';
            add.className='outline';
            add.textContent='Adicionar período';
            const button = document.createElement('button');
            button.className = 'outline company-confirm-link';
            button.textContent = 'Confirmar vínculo';
            function updateChoices() {
                options(period,[['','Selecione'],...state.periods.filter(item=>item.cnpj===company.value)
                    .map(item=>[item.period,monthName(item.period)+' de '+item.period.slice(0,4)])]);
                period.disabled=!company.value;
                add.disabled=!period.value || chosen.has(company.value+':'+period.value);
            }
            function updateList() {
                list.replaceChildren();
                for (const value of chosen) {
                    const li=document.createElement('li');
                    li.dataset.link=value;
                    li.textContent=known.get(value)+' ';
                    const remove=document.createElement('button');
                    remove.type='button';
                    remove.className='outline';
                    remove.textContent='Remover';
                    remove.onclick=()=>{chosen.delete(value);updateList();};
                    li.append(remove);
                    list.append(li);
                }
                list.hidden=!chosen.size;
                button.disabled=!chosen.size;
                add.disabled=!period.value || chosen.has(company.value+':'+period.value);
            }
            for (const [text,select] of [['Empresa',company],['Período',period]]) {
                const label=document.createElement('label');
                label.textContent=text;
                label.append(select);
                fields.append(label);
            }
            company.onchange=updateChoices;
            period.onchange=()=>{add.disabled=!period.value || chosen.has(company.value+':'+period.value);};
            add.onclick=()=>{if (known.has(company.value+':'+period.value)) chosen.add(company.value+':'+period.value);updateList();};
            fields.append(add);
            const actions = document.createElement('div');
            actions.className = 'company-report-actions';
            actions.append(button);
            if (report.available) actions.insertAdjacentHTML('beforeend',download('relatorio',report.id));
            form.append(fields,list,actions);
            card.append(summary,form);
            updateChoices();
            updateList();
            form.onsubmit = async event => {
                event.preventDefault();
                button.disabled = true;
                try {
                    await request('/api/empresas/relatorio/'+encodeURIComponent(report.id),{
                        method:'POST',headers:{'Content-Type':'application/json'},
                        body:JSON.stringify({periodos:[...chosen]})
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
            if (!state.periods.some(x=>x.cnpj===selection?.cnpj && x.period===selection.period))
                selection=[...state.periods].sort((a,b)=>b.period.localeCompare(a.period))[0];
            renderTree();
            pending();
            await openPeriod();
            status.textContent = '';
        } catch(error) { status.textContent = error.message; }
    }
    function load() {
        if (!loading) loading = fetchCompanies().finally(()=>{ loading = null; });
        return loading;
    }
    tree.onclick=event=>{
        const button=event.target.closest('button[data-period]');
        if (!button) return;
        selection={cnpj:button.dataset.cnpj,period:button.dataset.period};
        search.value='';
        switchView(false);
        openPeriod();
    };
    pendingNav.onclick=()=>switchView(true);
    search.oninput=render;
    for (const button of document.querySelectorAll('[data-company-tab]')) button.onclick=()=>{
        state.tab=button.dataset.companyTab;
        search.value='';
        render();
    };
    content.onclick = event => { const button=event.target.closest('button[data-id]'); if (button) openArchivedValidation(button); };
    window.nexfisLoadCompanies = load;
    el('companyRefresh').onclick = event => refreshButton(event.currentTarget,load);
})();
