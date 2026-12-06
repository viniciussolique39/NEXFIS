// Visão geral interativa: período do resumo, comparação com o período anterior e a lista de
// notas por trás de cada número (clique em um card ou num item da legenda).
(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const esc = value =>
        String(value ?? '').replace(
            /[&<>"']/g,
            c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
        );
    const number = new Intl.NumberFormat('pt-BR');
    const money = value =>
        typeof value === 'number'
            ? value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
            : '—';
    const when = iso => {
        const d = new Date(iso);
        return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('pt-BR');
    };
    const PERIOD_NAME = { 30: 'últimos 30 dias', 90: 'últimos 3 meses', 365: 'últimos 12 meses' };
    const STATUS = {
        OK: ['Bateu', 'good'],
        VALIDADO: ['Validada', 'info'],
        DIVERGENTE: ['Valor diferente', 'warning'],
        CONFERIR: ['Conferir', 'warning'],
        ERRO: ['Arquivo com erro', 'critical'],
        FALTANTE: ['Fora do relatório', 'critical'],
        CANCELADA: ['Cancelada', 'neutral'],
        SEM_XML: ['Sem XML', 'critical'],
    };
    // Mais é melhor (conformes) ou pior (pendências)?
    const BETTER_UP = { ok: true, revisar: false, faltantes: false, linhasSemXml: false };

    let dias = '';
    let aberta = null;
    let busca = '';
    let timer = null;

    function storage(value) {
        try {
            if (value === undefined) return localStorage.getItem('nexfis.painel.dias') || '';
            localStorage.setItem('nexfis.painel.dias', value);
        } catch {}
        return '';
    }

    function marcarPeriodo() {
        for (const button of document.querySelectorAll('.ov-period [data-dias]'))
            button.setAttribute('aria-pressed', String(button.dataset.dias === dias));
    }

    // "▲ 3 vs. 30 dias anteriores", colorido conforme melhorou ou piorou.
    function delta(el, atual, anterior, betterUp, suffix = '') {
        if (!el) return;
        if (!dias || anterior == null) {
            el.hidden = true;
            return;
        }
        const diff = atual - anterior;
        el.hidden = false;
        if (Math.abs(diff) < 1e-9) {
            el.dataset.trend = 'flat';
            el.textContent = `igual aos ${PERIOD_NAME[dias].replace('últimos ', '')} anteriores`;
            return;
        }
        const good = betterUp ? diff > 0 : diff < 0;
        el.dataset.trend = good ? 'good' : 'bad';
        const valor = suffix
            ? Math.abs(diff).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + suffix
            : number.format(Math.abs(diff));
        el.textContent = `${diff > 0 ? '▲' : '▼'} ${valor} vs. período anterior`;
    }

    const rate = t => (t?.total ? ((t.ok || 0) / t.total) * 100 : null);

    window.nexfisPainel = data => {
        dias = data?.dias ? String(data.dias) : '';
        marcarPeriodo();
        const atual = data?.atual || {};
        const anterior = data?.anterior || null;
        const a = anterior || {};
        const temAnterior = Boolean(anterior && anterior.total);
        const rateNow = rate(atual);
        const ratePrev = rate(anterior);
        delta(
            $('ovRateDelta'),
            rateNow ?? 0,
            temAnterior && ratePrev != null ? ratePrev : null,
            true,
            ' p.p.'
        );
        if (rateNow == null) $('ovRateDelta').hidden = true;
        const revisar = t => (t.divergentes || 0) + (t.conferir || 0);
        delta($('ovOkDelta'), atual.ok || 0, temAnterior ? a.ok || 0 : null, BETTER_UP.ok);
        delta($('ovReviewDelta'), revisar(atual), temAnterior ? revisar(a) : null, BETTER_UP.revisar);
        delta(
            $('ovMissingDelta'),
            atual.faltantes || 0,
            temAnterior ? a.faltantes || 0 : null,
            BETTER_UP.faltantes
        );
        delta($('ovOrphanDelta'), atual.linhasSemXml || 0, temAnterior ? a.linhasSemXml || 0 : null, false);
        if (dias && !atual.total)
            $('ovMeta').textContent =
                `Nenhuma conferência nos ${PERIOD_NAME[dias]}. Escolha um período maior.`;
        else if (dias)
            $('ovMeta').textContent =
                `${PERIOD_NAME[dias][0].toUpperCase()}${PERIOD_NAME[dias].slice(1)} · ${$('ovMeta').textContent}`;
        for (const tile of document.querySelectorAll('.ov-tile[data-categoria]')) {
            const value =
                Number(String(tile.querySelector('strong')?.textContent || '0').replace(/\D/g, '')) || 0;
            tile.disabled = !value;
            tile.setAttribute(
                'aria-label',
                `${tile.querySelector('.ov-label')?.textContent.trim()}: ${number.format(value)}. ${value ? 'Ver a lista.' : ''}`
            );
        }
    };

    // Lista de notas ---------------------------------------------------------------
    function dialog() {
        let box = $('ovDetail');
        if (box) return box;
        box = document.createElement('dialog');
        box.id = 'ovDetail';
        box.className = 'ov-detail';
        box.setAttribute('aria-labelledby', 'ovDetailTitle');
        box.innerHTML =
            `<div class="ov-detail-head"><div><h2 id="ovDetailTitle">Notas</h2><p id="ovDetailMeta"></p></div><button type="button" class="ov-detail-close" aria-label="Fechar">×</button></div>` +
            `<label class="ov-detail-search"><span class="ov-sr">Buscar</span><input type="search" id="ovDetailSearch" placeholder="Buscar por número, emitente, CNPJ ou chave" autocomplete="off"></label>` +
            `<div class="ov-detail-body" id="ovDetailBody" aria-live="polite"></div>` +
            `<div class="ov-detail-foot"><small id="ovDetailCount"></small><button type="button" class="outline" id="ovDetailCsv">Baixar CSV</button></div>`;
        document.body.append(box);
        box.querySelector('.ov-detail-close').onclick = () => box.close();
        box.addEventListener('click', event => {
            if (event.target === box) box.close();
        });
        $('ovDetailSearch').addEventListener('input', event => {
            busca = event.target.value;
            clearTimeout(timer);
            timer = setTimeout(carregar, 250);
        });
        $('ovDetailCsv').onclick = baixarCsv;
        box.addEventListener('close', () => {
            aberta = null;
        });
        return box;
    }

    let ultima = null;

    async function carregar() {
        if (!aberta) return;
        const params = new URLSearchParams({ categoria: aberta, limite: '300' });
        if (dias) params.set('dias', dias);
        if (busca.trim()) params.set('q', busca.trim());
        $('ovDetailBody').setAttribute('aria-busy', 'true');
        try {
            const response = await fetch('/api/stats/notas?' + params, { cache: 'no-store' });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Não foi possível listar.');
            ultima = data;
            render(data);
        } catch (error) {
            $('ovDetailBody').innerHTML = `<p class="ov-detail-empty">${esc(error.message)}</p>`;
        } finally {
            $('ovDetailBody').removeAttribute('aria-busy');
        }
    }

    function render(data) {
        $('ovDetailTitle').textContent = data.nome;
        $('ovDetailMeta').textContent = dias ? PERIOD_NAME[dias] : 'todo o histórico';
        $('ovDetailCount').textContent = data.total
            ? data.mostrando < data.total
                ? `Mostrando ${number.format(data.mostrando)} de ${number.format(data.total)} · use a busca para achar uma nota`
                : `${number.format(data.total)} ${data.total === 1 ? 'item' : 'itens'}`
            : '';
        $('ovDetailCsv').disabled = !data.total;
        if (!data.itens.length) {
            $('ovDetailBody').innerHTML =
                `<p class="ov-detail-empty">${busca.trim() ? 'Nada encontrado com essa busca.' : 'Nenhuma nota nesta categoria.'}</p>`;
            return;
        }
        $('ovDetailBody').innerHTML =
            '<ul class="ov-detail-list">' +
            data.itens
                .map(item => {
                    const [label, tone] = STATUS[item.status] || [item.status, 'neutral'];
                    const titulo =
                        item.tipo === 'erro'
                            ? esc(item.arquivo || 'Arquivo')
                            : `NF ${esc(item.numero ?? '—')}${item.serie != null ? ' / série ' + esc(item.serie) : ''}`;
                    const valor =
                        item.status === 'DIVERGENTE'
                            ? `${money(item.valor)} <small>no relatório ${money(item.valorRelatorio)}</small>`
                            : item.tipo === 'erro'
                              ? ''
                              : money(item.valor);
                    const sub = [
                        item.emitente,
                        item.tipo === 'linha' && item.linha ? 'linha ' + item.linha : null,
                        item.motivo,
                    ]
                        .filter(Boolean)
                        .map(esc)
                        .join(' · ');
                    return `<li><button type="button" class="ov-detail-row" data-id="${esc(item.validacao)}"><span class="ov-detail-main"><b>${titulo}</b><small>${sub || '&nbsp;'}</small></span><span class="ov-detail-side"><span class="ov-pill" data-tone="${tone}">${esc(label)}</span><span class="ov-detail-value">${valor}</span><small>conferida em ${esc(when(item.data))}</small></span></button></li>`;
                })
                .join('') +
            '</ul>';
    }

    function baixarCsv() {
        if (!ultima?.itens?.length) return;
        const cell = value => {
            const textValue = String(value ?? '');
            // Evita que planilhas executem fórmulas vindas dos dados.
            const safe = /^[=+\-@\t\r]/.test(textValue) ? "'" + textValue : textValue;
            return `"${safe.replace(/"/g, '""')}"`;
        };
        const num = value => (typeof value === 'number' ? value.toFixed(2).replace('.', ',') : '');
        const linhas = [
            [
                'Categoria',
                'Número',
                'Série',
                'Emitente',
                'CNPJ',
                'Chave',
                'Valor XML',
                'Valor relatório',
                'Situação',
                'Motivo',
                'Conferida em',
                'Relatório',
            ],
            ...ultima.itens.map(item => [
                ultima.nome,
                item.numero ?? item.arquivo ?? '',
                item.serie ?? '',
                item.emitente ?? '',
                item.cnpj ?? '',
                item.chave ?? '',
                num(item.valor),
                num(item.valorRelatorio),
                (STATUS[item.status] || [item.status])[0],
                item.motivo ?? '',
                when(item.data),
                item.relatorio ?? '',
            ]),
        ];
        const csv = '﻿' + linhas.map(linha => linha.map(cell).join(';')).join('\r\n');
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        link.download = `NEXFIS-${ultima.categoria}-${new Date().toISOString().slice(0, 10)}.csv`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }

    function abrir(categoria) {
        aberta = categoria;
        busca = '';
        const box = dialog();
        $('ovDetailSearch').value = '';
        $('ovDetailBody').innerHTML = '<p class="ov-detail-empty">Carregando…</p>';
        if (!box.open) box.showModal();
        carregar();
    }

    document.addEventListener('click', event => {
        const periodo = event.target.closest('.ov-period [data-dias]');
        if (periodo) {
            dias = periodo.dataset.dias;
            storage(dias);
            marcarPeriodo();
            document.querySelector('.ov-summary')?.setAttribute('aria-busy', 'true');
            loadCumulativeStats();
            return;
        }
        const alvo = event.target.closest('.ov-summary [data-categoria]');
        if (alvo && !alvo.disabled) return abrir(alvo.dataset.categoria);
        const linha = event.target.closest('.ov-detail-row');
        if (linha) {
            $('ovDetail').close();
            openArchivedValidation(linha);
        }
    });

    dias = storage();
    marcarPeriodo();
})();
