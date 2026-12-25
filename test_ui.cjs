const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
async function test(browser, width) {
  const page = await browser.newPage({ offline: true, viewport: { width, height: 820 } });
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.log(e.message);
  });
  page.setDefaultTimeout(4000);
  await page.goto(pathToFileURL(path.resolve(process.argv[2] || 'dist/Portfolio.html')).href);
  const f = page.frameLocator('#app');
  const click = (name) => f.getByRole('button', { name, exact: true }).click();
  const visible = (s) => f.getByText(s, { exact: false }).first().waitFor();
  const bounds = () => f.locator('body').evaluate((n) => n.scrollWidth <= n.clientWidth + 1);
  await visible('Distribuzione');
  await f.locator('canvas').waitFor();
  assert(await bounds());
  if (process.env.SCREENSHOTS)
    await page.locator('#app').screenshot({ path: process.env.SCREENSHOTS + '/' + width + '.png' });
  await click('7d');
  await f.locator('canvas').waitFor();
  await f.locator('select').selectOption('usd');
  await f.locator('canvas').waitFor();
  const send = async (op) => {
    await click('Proponi modifica');
    await visible('Proposta in attesa').catch(async (e) => {
      console.log(
        op,
        await f.locator('#status').textContent(),
        await f.locator('#feedback').textContent(),
        await page.locator('#status').textContent(),
        await f.locator(':invalid').count(),
      );
      throw e;
    });
    assert((await page.locator('#status').textContent()).includes(' · ' + op + ' · '));
    return JSON.parse(await page.locator('#details').textContent());
  };
  await click('Monete');
  await f.getByPlaceholder('Cerca per simbolo o nome').fill('Bitco');
  await f.locator('.row').first().click();
  await visible('Riserva di lungo periodo');
  await click('Gestisci i piani');
  await visible('Tocca il pulsante');
  assert.match(await page.locator('#status').textContent(), /shortcut · plans/);
  await click('Modifica');
  await f.locator('[name=thesis]').fill('Test');
  assert.equal((await send('set_plan')).thesis, 'Test');
  await click('‹ Indietro');
  await click('+ Segui');
  await f.locator('[name=symbol]').fill('ETH');
  await send('follow_coin');
  await click('Conti');
  await f.locator('.row').filter({ hasText: 'Riserva BTC' }).click();
  await click('Transazioni');
  await click('Cerca');
  await visible('0.035 BTC');
  const dates = f.locator('input[type=date]');
  const start = await dates.first().inputValue();
  const end = await dates.last().inputValue();
  await dates.last().fill(start);
  assert(await f.getByRole('button', { name: 'Cerca', exact: true }).isDisabled());
  assert.equal(await f.getByText('0.035 BTC').count(), 0);
  await dates.last().fill(end);
  await click('Cerca');
  await visible('0.035 BTC');
  assert(await bounds());
  await click('Conti');
  await f.locator('.row').filter({ hasText: 'Conto manuale' }).click();
  await f.locator('.row').filter({ hasText: 'SOL' }).click();
  await f.locator('[name=amount]').fill('5.75');
  assert.equal((await send('set_account_coin')).amount, '5.75');
  await click('Rinomina');
  await f.locator('[name=label]').fill('Test');
  await send('rename_account');
  await click('Conti');
  await click('Gestisci conti e wallet');
  await visible('Tocca il pulsante');
  assert.match(await page.locator('#status').textContent(), /shortcut · accounts/);
  await click('+ Conto manuale');
  await f.locator('[name=label]').fill('Test');
  await send('add_account');
  await f.locator('.row').filter({ hasText: 'Wallet Ethereum' }).click();
  await click('Rileggi saldi');
  await send('refresh_account');
  await click('Regole');
  await click('Chiavi API · Blockscout e prezzi');
  await visible('Tocca il pulsante');
  assert.match(await page.locator('#status').textContent(), /shortcut · credentials/);
  assert.equal(await f.locator('input[type=password]').count(),0);
  await click('Modifica filtro');
  await send('set_small');
  await click('Modifica');
  await f.locator('[name=rules]').fill('Test');
  await send('set_rules');
  assert(await bounds());
  assert.deepEqual(errors, []);
  await page.close();
  console.log(width, 'OK');
}
async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    for (const width of [320, 375, 390, 430, 1200]) await test(browser, width);
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
