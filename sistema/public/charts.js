// NEXFIS: gráfico de rosca com a distribuição dos resultados da conferência.
let lastChartSummary = null;
const chartColors = ['#22c55e', '#f59e0b', '#a855f7', '#06b6d4', '#ef4444'];
const chartNames = ['Validado', 'Faltantes', 'Divergentes', 'Conferir', 'Canceladas'];
const chartNote = 'Participação de cada situação no total de ocorrências.';

window.addEventListener('resize', () => {
    if (lastChartSummary) drawChart(lastChartSummary);
});

function drawChart(summary) {
    lastChartSummary = summary;
    const items = [
        summary.ok || 0,
        summary.faltantes || 0,
        summary.divergentes || 0,
        summary.conferir || 0,
        summary.canceladas || 0,
    ];
    const total = items.reduce((a, b) => a + b, 0);

    const canvas = $('resultChart');
    const width = Math.max(300, Math.floor(canvas.parentElement.clientWidth || 560));
    const height = 290;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';

    const c = canvas.getContext('2d');
    c.scale(dpr, dpr);
    c.clearRect(0, 0, width, height);
    const ink = '#f3f5f8';
    const muted = '#9aa3b2';
    const grid = '#333843';
    const text = (value, x, y, size, color, weight = '500') => {
        c.font = `${weight} ${size}px system-ui, sans-serif`;
        c.fillStyle = color;
        c.textAlign = 'center';
        c.fillText(String(value), x, y);
    };

    const cx = width / 2;
    const cy = 143;
    const radius = 105;
    c.lineWidth = 25;
    c.lineCap = 'butt';
    if (total === 0) {
        c.beginPath();
        c.arc(cx, cy, radius, 0, Math.PI * 2);
        c.strokeStyle = grid;
        c.lineWidth = 24;
        c.stroke();
    }
    let angle = -Math.PI / 2;
    items.forEach((value, i) => {
        if (!value || !total) return;
        const sweep = (value / total) * Math.PI * 2;
        c.beginPath();
        c.arc(cx, cy, radius, angle, angle + sweep);
        c.strokeStyle = chartColors[i];
        c.stroke();
        angle += sweep;
    });
    text(total, cx, cy + 4, 36, ink, '750');
    text('ocorrências', cx, cy + 28, 12, muted);

    const percent = value => (total ? ((100 * value) / total).toFixed(1).replace('.', ',') : '0,0');
    $('chartLegend').innerHTML =
        items
            .map(
                (value, i) =>
                    `<div class="legendrow"><i style="background:${chartColors[i]}"></i><span>${chartNames[i]}</span><b>${value}</b><small>${percent(value)}%</small></div>`
            )
            .join('') +
        `<div class="charttotal"><span>Total de ocorrências</span><strong>${total}</strong></div>`;
    $('chartNote').textContent = chartNote;
}
