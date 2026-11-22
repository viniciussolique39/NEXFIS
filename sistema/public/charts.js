// NEXFIS: charts
let lastChartSummary = null;
const chartColors = ['#22c55e', '#f59e0b', '#a855f7', '#06b6d4', '#ef4444'];
const chartNames = ['Validado', 'Faltantes', 'Divergentes', 'Conferir', 'Canceladas'];
const chartNotes = { donut: 'Participação de cada situação no total de ocorrências.', pie: 'Proporção de cada resultado da conferência.', bar: 'Quantidade de documentos por classificação.', horizontal: 'Comparação direta das quantidades por classificação.', waterfall: 'Acúmulo progressivo das ocorrências por classificação (não representa fluxo financeiro).', line: 'Total acumulado por classificação, não por data.' };

window.addEventListener('resize', () => { if (lastChartSummary)
    drawChart(lastChartSummary); });
function drawChart(s) {
    lastChartSummary = s;
    const items = [s.ok || 0, s.faltantes || 0, s.divergentes || 0, s.conferir || 0, s.canceladas || 0];
    const total = items.reduce((a, b) => a + b, 0), type = 'donut';
    const canvas = $('resultChart'), container = canvas.parentElement;
    const w = Math.max(300, Math.floor(container.clientWidth || 560)), h = 290, dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    const c = canvas.getContext('2d');
    c.scale(dpr, dpr);
    c.clearRect(0, 0, w, h);
    const ink = '#f3f5f8', muted = '#9aa3b2', grid = '#333843';
    const text = (t, x, y, size = 12, color = ink, align = 'left', weight = '500') => { c.font = `${weight} ${size}px system-ui, sans-serif`; c.fillStyle = color; c.textAlign = align; c.fillText(String(t), x, y); };
    const round = (x, y, bw, bh, r, color) => { if (bh <= 0)
        return; c.fillStyle = color; c.beginPath(); c.roundRect(x, y, bw, bh, Math.min(r, bw / 2, bh / 2)); c.fill(); };
    if (type === 'donut' || type === 'pie') {
        const cx = w / 2, cy = 143, r = 105;
        let angle = -Math.PI / 2;
        if (total === 0) {
            c.beginPath();
            c.arc(cx, cy, r, 0, Math.PI * 2);
            c.strokeStyle = grid;
            c.lineWidth = type === 'donut' ? 24 : 2;
            c.stroke();
        }
        items.forEach((v, i) => { if (!v || !total)
            return; const sweep = v / total * Math.PI * 2; c.beginPath(); c.arc(cx, cy, r, angle, angle + sweep); if (type === 'pie') {
            c.lineTo(cx, cy);
            c.closePath();
            c.fillStyle = chartColors[i];
            c.fill();
        }
        else {
            c.strokeStyle = chartColors[i];
            c.lineWidth = 25;
            c.lineCap = 'butt';
            c.stroke();
        } angle += sweep; });
        if (type === 'donut') {
            text(total, cx, cy + 4, 36, ink, 'center', '750');
            text('ocorrências', cx, cy + 28, 12, muted, 'center');
        }
    }
    else if (type === 'bar' || type === 'horizontal') {
        const max = Math.max(1, ...items);
        if (type === 'bar') {
            const left = 35, right = w - 15, top = 25, bottom = 244, plotH = bottom - top;
            for (let k = 0; k <= 4; k++) {
                const y = bottom - k * plotH / items.length;
                c.strokeStyle = grid;
                c.lineWidth = 1;
                c.beginPath();
                c.moveTo(left, y);
                c.lineTo(right, y);
                c.stroke();
                text(Math.round(max * k / 4), left - 8, y + 4, 10, muted, 'right');
            }
            const slot = (right - left) / items.length;
            items.forEach((v, i) => { const bh = v / max * (plotH - 12), x = left + i * slot + slot * .22; round(x, bottom - bh, slot * .56, bh, 7, chartColors[i]); text(v, x + slot * .28, bottom - bh - 9, 13, ink, 'center', '700'); text(chartNames[i], x + slot * .28, bottom + 22, 10, muted, 'center'); });
        }
        else {
            const left = 105, right = w - 35, top = 24, slot = 62;
            items.forEach((v, i) => { const y = top + i * slot; text(chartNames[i], left - 12, y + 20, 12, muted, 'right'); round(left, y, Math.max(0, (right - left) * v / max), 30, 6, chartColors[i]); text(v, Math.min(right - 2, left + (right - left) * v / max + 8), y + 20, 13, ink, 'right', '700'); });
        }
    }
    else if (type === 'waterfall') {
        const left = 30, right = w - 15, bottom = 242, top = 30, max = Math.max(total, 1), slot = (right - left) / items.length;
        let running = 0;
        items.forEach((v, i) => { const x = left + i * slot + slot * .18, prev = running; running += v; const y = bottom - running / max * (bottom - top), bh = v / max * (bottom - top); round(x, y, slot * .64, bh, 5, chartColors[i]); text('+' + v, x + slot * .32, y - 9, 12, ink, 'center', '700'); text(chartNames[i], x + slot * .32, bottom + 22, 10, muted, 'center'); if (i < items.length - 1) {
            c.strokeStyle = grid;
            c.setLineDash([4, 4]);
            c.beginPath();
            c.moveTo(x + slot * .64, y);
            c.lineTo(x + slot, y);
            c.stroke();
            c.setLineDash([]);
        } });
    }
    else if (type === 'line') {
        const left = 42, right = w - 22, top = 32, bottom = 240, max = Math.max(total, 1), slot = (right - left) / Math.max(1, items.length - 1);
        let acc = 0;
        const pts = items.map((v, i) => { acc += v; return [left + i * slot, bottom - acc / max * (bottom - top), acc]; });
        for (let k = 0; k <= 4; k++) {
            const y = bottom - (bottom - top) * k / items.length;
            c.strokeStyle = grid;
            c.beginPath();
            c.moveTo(left, y);
            c.lineTo(right, y);
            c.stroke();
        }
        c.beginPath();
        pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y));
        c.lineTo(right, bottom);
        c.lineTo(left, bottom);
        c.closePath();
        const g = c.createLinearGradient(0, top, 0, bottom);
        g.addColorStop(0, '#ff6a0055');
        g.addColorStop(1, '#ff6a0000');
        c.fillStyle = g;
        c.fill();
        c.beginPath();
        pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y));
        c.strokeStyle = '#ff6a00';
        c.lineWidth = 3;
        c.stroke();
        pts.forEach(([x, y, v], i) => { c.beginPath(); c.arc(x, y, 5, 0, Math.PI * 2); c.fillStyle = chartColors[i]; c.fill(); text(v, x, y - 13, 12, ink, 'center', '700'); text(chartNames[i], x, bottom + 22, 10, muted, 'center'); });
    }
    $('chartLegend').innerHTML = items.map((v, i) => `<div class="legendrow"><i style="background:${chartColors[i]}"></i><span>${chartNames[i]}</span><b>${v}</b><small>${total ? (100 * v / total).toFixed(1).replace('.', ',') : '0,0'}%</small></div>`).join('') + `<div class="charttotal"><span>Total de ocorrências</span><strong>${total}</strong></div>`;
    $('chartNote').textContent = chartNotes[type];
}
