const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(path.join(process.cwd(), 'qa-tools/node_modules/playwright'));
(async () => {
    const browser = await chromium.launch({channel:'msedge'});
    try {
        const page = await browser.newPage({acceptDownloads:true});
        await page.goto('http://127.0.0.1:4100');
        await page.evaluate(() => {
            lastValidationId = '301f2f28-a156-4d7a-b916-2c172af5f292';
            document.getElementById('filter').value = 'VALIDADO';
            document.getElementById('search').value = '123';
        });
        for (const mode of ['sintetico','analitico']) {
            await page.evaluate(mode => {
                document.getElementById('auditPdfMode').value = mode;
                document.getElementById('exportPdf').click();
            }, mode);
            const dialog = page.locator('#auditPdfPreview');
            await dialog.waitFor({state:'visible'});
            const pdf = await page.evaluate(async () => Array.from(new Uint8Array(await (
                await fetch(document.getElementById('auditPdfFrame').src)
            ).arrayBuffer())));
            assert.equal(Buffer.from(pdf).subarray(0,4).toString(),'%PDF');
            const download = page.waitForEvent('download');
            await dialog.getByText('Baixar PDF').click();
            assert.deepEqual(await fs.readFile(await (await download).path()),Buffer.from(pdf));
            await dialog.getByRole('button',{name:'Fechar'}).click();
            await dialog.waitFor({state:'hidden'});
            await page.waitForFunction(()=>!document.getElementById('auditPdfFrame').hasAttribute('src'));
        }
        console.log('Edge: filtros, download idêntico à prévia, fechar e reabrir.');
    } finally { await browser.close(); }
})().catch(error=>{ console.error(error); process.exitCode=1; });
