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
        const fixture = await page.evaluate(async () => {
            await fetch('/api/installation/profile',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Teste de conferência'})});
            const ids = [];
            for (const amount of ['15,00','10,00']) {
                const form = new FormData();
                const key = '35261100000000000000550010000003211000000000';
                form.append('xmls', new Blob(['<NFe><infNFe Id="NFe'+key+'"><ide><mod>55</mod><nNF>321</nNF><serie>1</serie></ide><total><ICMSTot><vNF>10</vNF></ICMSTot></total></infNFe></NFe>']), 'teste.xml');
                form.append('report',new Blob(['Documento;Valor\n321 / 1;'+amount]), 'teste.csv');
                const response = await fetch('/api/validate',{method:'POST',body:form});
                const data = await response.json();
                if (!response.ok) throw Error(data.error);
                ids.push(data.id);
            }
            return ids;
        });
        await page.reload();
        await page.evaluate(() => window.page('historico'));
        const first = page.locator('[data-compare-validation="'+fixture[0]+'"]');
        await first.waitFor({state:'attached'});
        await first.evaluate(box=>box.click());
        await page.locator('[data-compare-validation="'+fixture[1]+'"]').evaluate(box=>box.click());
        await page.locator('#historyCompare').evaluate(button=>button.click());
        const compare = page.locator('#historyCompareDialog');
        await compare.waitFor({state:'visible'});
        assert.match(await compare.innerText(),/Pendência resolvida/);
        await compare.getByRole('button',{name:'Fechar'}).click();
        await page.locator('.history-open[data-id="'+fixture[0]+'"]').evaluate(button=>button.click());
        const summary = page.locator('#differenceSummary');
        await summary.waitFor({state:'visible'});
        assert.match(await summary.innerText(),/Valor total divergente/);
        await summary.getByRole('button',{name:'Conferir nota'}).click();
        const detail = page.locator('#docDialog');
        await detail.waitFor({state:'visible'});
        assert.match(await detail.innerText(),/XML e relatório lado a lado/);
        assert.match(await detail.innerText(),/15,00/);
        console.log('Edge: diferença, valores lado a lado e pendência resolvida no histórico.');
        await detail.evaluate(dialog => dialog.close());
        const companyRecord = await page.evaluate(async () => {
            const form = new FormData();
            const key = '35261100000000000000550010000008911000000000';
            form.append('xmls',new Blob(['<NFe><infNFe Id="NFe'+key+'"><ide><mod>55</mod><nNF>891</nNF><serie>1</serie><dhEmi>2027-01-31T23:50:00-04:00</dhEmi></ide><emit><CNPJ>12345678000190</CNPJ><xNome>Mercado Teste</xNome></emit><total><ICMSTot><vNF>10</vNF></ICMSTot></total></infNFe></NFe>']),'empresa.xml');
            form.append('report',new Blob(['Documento;Valor\n891 / 1;10,00']),'empresa.csv');
            const response = await fetch('/api/validate',{method:'POST',body:form});
            const result = await response.json();
            if (!response.ok) throw Error(result.error);
            return result.id;
        });
        await page.evaluate(()=>window.page('empresas'));
        await page.locator('#companyContent').getByText('891 / 1').waitFor();
        assert.equal(await page.locator('#companyTree button[aria-current]').getAttribute('data-period'),'2027-01');
        await page.locator('#companySearch').fill('000000891');
        await page.locator('#companyContent').getByText('891 / 1').waitFor();
        await page.locator('#companySearch').fill('inexistente');
        await page.locator('#companyContent').getByText('Nenhum registro neste período.').waitFor();
        await page.locator('#companySearch').clear();
        async function checkRefresh(button, endpoint) {
            await Promise.all([
                page.waitForResponse(response => new URL(response.url()).pathname === endpoint && response.ok()),
                page.locator(button).click()
            ]);
            await page.waitForFunction(selector => !document.querySelector(selector).disabled, button);
        }
        await checkRefresh('#companyRefresh','/api/empresas');
        await checkRefresh('#headerRefreshButton','/api/empresas/12345678000190/2027-01');
        await page.locator('#companyPendingNav').click();
        const card = page.locator('#companyPending details').filter({hasText:'empresa.csv'});
        await card.locator('summary').click();
        const pending = card.locator('form');
        const geometry = await pending.locator('.company-link-fields').evaluate(fields => {
            const [company,period] = [...fields.querySelectorAll('select')].map(el=>el.getBoundingClientRect());
            const add = fields.querySelector('button').getBoundingClientRect();
            return {separated:company.right <= period.left || company.bottom <= period.top,
                actionBelow:add.top >= Math.max(company.bottom,period.bottom)};
        });
        assert.deepEqual(geometry,{separated:true,actionBelow:true});
        await pending.getByLabel('Empresa',{exact:true}).selectOption('12345678000190');
        await pending.getByLabel('Período',{exact:true}).selectOption('2027-01');
        await pending.getByRole('button',{name:'Adicionar período'}).click();
        await pending.getByRole('button',{name:'Confirmar vínculo'}).click();
        await page.getByText('Vínculo confirmado.',{exact:true}).waitFor();
        await page.locator('#companyTree button[data-cnpj="12345678000190"][data-period="2027-01"]').click();
        await page.locator('[data-company-tab="reports"]').click();
        await page.locator('#companyContent').getByText('empresa.csv').waitFor();
        await page.locator('[data-company-tab="history"]').click();
        await page.locator('#companyContent button[data-id="'+companyRecord+'"]').click();
        await page.locator('#resultsArea').waitFor({state:'visible'});
        await checkRefresh('#headerRefreshButton','/api/history/'+companyRecord);
        await page.evaluate(()=>window.page('auditoria'));
        await checkRefresh('#auditRefresh','/api/audit');
        await page.evaluate(()=>window.page('configuracoes'));
        await checkRefresh('#cfgRefresh','/api/system/info');
        console.log('Edge: empresas, classificação e quatro botões de atualização.');


    } finally { await browser.close(); }
})().catch(error=>{ console.error(error); process.exitCode=1; });
