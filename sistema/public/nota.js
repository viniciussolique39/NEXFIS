// Consulta de uma nota pela chave de acesso. Usada pelo app do celular depois de ler o QR Code
// do cupom (window.nexfisConsultarNota) e pelo endereço do portal com #nota=<chave>.
(() => {
    'use strict';
    const STATUS = {
        OK: ['Bateu com o relatório', 'good'],
        VALIDADO: ['Validada, sem relatório', 'info'],
        DIVERGENTE: ['Valor diferente do relatório', 'warning'],
        CONFERIR: ['Precisa de conferência', 'warning'],
        FALTANTE: ['Não está no relatório', 'critical'],
        CANCELADA: ['Cancelada', 'neutral'],
    };
    const SITUACAO = { AUTORIZADA: 'good', CANCELADA: 'neutral', DENEGADA: 'critical' };
    const money = value =>
        typeof value === 'number'
            ? value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
            : '—';
    const cnpj = value =>
        /^\d{14}$/.test(value || '')
            ? value.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
            : value || '—';
    const key = value => String(value || '').replace(/(\d{4})(?=\d)/g, '$1 ');
    const when = iso => {
        const d = new Date(iso);
        return Number.isNaN(d.getTime())
            ? '—'
            : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    };
    const pill = (text, tone) => `<span class="nt-pill" data-tone="${tone}">${esc(text)}</span>`;

    function dialog() {
        let box = document.getElementById('notaDialog');
        if (box) return box;
        box = document.createElement('dialog');
        box.id = 'notaDialog';
        box.className = 'nt-dialog';
        box.setAttribute('aria-labelledby', 'notaTitle');
        box.innerHTML =
            '<div class="nt-head"><h2 id="notaTitle">Consulta de nota</h2><button type="button" class="outline" data-close aria-label="Fechar">✕</button></div><div class="nt-body" id="notaBody"></div>';
        box.addEventListener('click', event => {
            if (event.target === box || event.target.closest('[data-close]')) box.close();
            const open = event.target.closest('button[data-id]');
            if (open) {
                box.close();
                openArchivedValidation(open);
            }
        });
        document.body.append(box);
        return box;
    }

    function render(data) {
        const nota = data.nota;
        document.getElementById('notaTitle').textContent = nota
            ? `NF ${nota.numero} / série ${nota.serie}`
            : 'Nota não encontrada';
        if (!nota) {
            document.getElementById('notaBody').innerHTML =
                `<p class="nt-empty">Esta nota ainda não passou por nenhuma validação no NEXFIS.</p><p class="nt-key">${esc(key(data.chave))}</p>`;
            return;
        }
        const facts = [
            ['Emitente', `${esc(nota.emitente || '—')}<small>CNPJ ${esc(cnpj(nota.cnpj))}</small>`],
            ['Emissão', esc(when(nota.emissao))],
            ['Valor', esc(money(nota.valor))],
            ['Situação', pill(nota.situacao || '—', SITUACAO[nota.situacao] || 'neutral')],
        ];
        const rows = data.validacoes
            .map(v => {
                const [label, tone] = STATUS[v.status] || [v.status, 'neutral'];
                const detail = [
                    v.relatorio ? esc(v.relatorio) : 'Sem relatório',
                    v.status === 'DIVERGENTE' && v.valorRelatorio != null
                        ? `no relatório: ${esc(money(v.valorRelatorio))}`
                        : null,
                ]
                    .filter(Boolean)
                    .join(' · ');
                return `<li><div><b>${esc(when(v.data))}</b><small>${detail}</small>${pill(label, tone)}</div><button type="button" class="outline" data-id="${esc(v.id)}">Abrir resultados</button></li>`;
            })
            .join('');
        document.getElementById('notaBody').innerHTML =
            `<dl class="nt-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` +
            `<h3>Validações com esta nota (${data.validacoes.length})</h3><ul class="nt-list">${rows}</ul>` +
            `<p class="nt-key">${esc(key(data.chave))}</p>`;
    }

    async function consultar(text) {
        const box = dialog();
        document.getElementById('notaTitle').textContent = 'Consultando nota…';
        document.getElementById('notaBody').innerHTML = '<p class="nt-empty">Procurando no histórico…</p>';
        if (!box.open) box.showModal();
        try {
            const response = await fetch(
                '/api/notas/' + encodeURIComponent(String(text || '').slice(0, 2000)),
                {
                    cache: 'no-store',
                }
            );
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Não foi possível consultar a nota.');
            render(data);
        } catch (error) {
            document.getElementById('notaTitle').textContent = 'Consulta de nota';
            document.getElementById('notaBody').innerHTML = `<p class="nt-empty">${esc(error.message)}</p>`;
        }
    }
    window.nexfisConsultarNota = consultar;

    // Endereço com #nota=<chave> ou #validacao=<id> (toque numa notificação do app):
    // abre a consulta ou os resultados assim que a pessoa estiver logada.
    function fromHash() {
        const nota = /^#nota=(.+)$/.exec(location.hash);
        const validacao = /^#validacao=([0-9a-f-]{36})$/i.exec(location.hash);
        if (!nota && !validacao) return;
        if (!window.nexfisCurrentUser?.()) return; // volta aqui no evento nexfis:login
        history.replaceState(null, '', location.pathname + location.search);
        if (nota) return consultar(decodeURIComponent(nota[1]));
        const button = document.createElement('button');
        button.dataset.id = validacao[1];
        openArchivedValidation(button);
    }
    window.addEventListener('hashchange', fromHash);
    window.addEventListener('nexfis:login', fromHash);
})();
