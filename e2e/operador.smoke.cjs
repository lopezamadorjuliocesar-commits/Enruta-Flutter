'use strict';
// Humo E2E: datos de operador en «Mi perfil → Operador» y su uso en la Carta Porte (traído de enruta-app-bd).
// Requisitos: `npm run seed:reset`, backend en :3000 y `npm start` en :4200.
const { chromium } = require('playwright');
const BASE = process.env.E2E_BASE || 'http://localhost:4200';
const PASS = 'Demo12345678';
const results = [];
const step = async (name, fn) => { try { await fn(); results.push(true); console.log(`  ✓ ${name}`); } catch (e) { results.push(false); console.log(`  ✗ ${name}\n      ${e.message.split('\n')[0]}`); } };
const expectText = (page, t) => page.getByText(t, { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });
async function login(page, email) {
  await page.goto(BASE + '/'); await expectText(page, 'Inicia sesión');
  await page.fill('input[name="loginEmail"]', email); await page.fill('input[name="loginPassword"]', PASS); await page.click('button[type="submit"]:has-text("Entrar")');
  await expectText(page, 'Torre de control');
}

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const R = await (await browser.newContext({ locale: 'es-MX' })).newPage(); const A = await (await browser.newContext({ locale: 'es-MX' })).newPage();
  console.log('Operador y Carta Porte — humo E2E');
  await step('1. el repartidor captura RFC, CURP y licencia en Mi perfil → Operador', async () => {
    await login(R, 'repartidor@enruta.mx'); await R.click('.nav-item:has-text("Mi perfil")'); await R.click('button:has-text("Operador (Carta Porte)")');
    await R.fill('input[name="orfc"]', 'reca800101ab1'); await R.fill('input[name="ocurp"]', 'RECA800101HVZRRF09'); await R.fill('input[name="olic"]', 'VZ1234567');
    await R.selectOption('select[name="otype"]', 'B'); await R.fill('input[name="oexp"]', '2030-06-30');
    await R.click('button:has-text("Guardar datos de operador")'); await expectText(R, 'Datos de operador guardados'); await expectText(R, 'Licencia vigente');
    await R.reload(); await R.click('.nav-item:has-text("Mi perfil")'); await R.click('button:has-text("Operador (Carta Porte)")');
    await R.waitForFunction(() => document.querySelector('input[name="orfc"]')?.value === 'RECA800101AB1', null, { timeout: 10000 });
  });
  await step('2. el administrador llena la figura de transporte de la Carta Porte con ese operador', async () => {
    await login(A, 'demo@enruta.mx'); await A.click('.nav-item:has-text("Carta Porte")');
    const sel = A.locator('label.cp-fill select').first(); await sel.waitFor();
    const value = await sel.locator('option', { hasText: 'Repartidor' }).first().getAttribute('value'); await sel.selectOption(value);
    const card = A.locator('.cp-card', { has: A.locator('label.cp-fill') }).first();
    await A.waitForFunction(() => [...document.querySelectorAll('.cp-card input')].some((i) => i.value === 'RECA800101AB1'), null, { timeout: 10000 });
    if (!(await card.locator('input').evaluateAll((els) => els.some((e) => e.value === 'VZ1234567')))) throw new Error('no se llenó la licencia');
  });
  await browser.close();
  const ok = results.filter(Boolean).length; console.log(`\n${ok}/${results.length} pasos correctos`); process.exit(ok === results.length ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
