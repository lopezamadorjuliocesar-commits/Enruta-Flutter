'use strict';
// Humo E2E del portal de negocios (traído de enruta-app-bd) sobre el stack real: PostgreSQL + backend + Angular.
// Requisitos: `npm run seed:reset`, backend en :3000 y `npm start` en :4200 (igual que los humos de las fases 1–3).
//   node e2e/portal.smoke.cjs        (E2E_BASE=http://localhost:4200 por defecto; E2E_SHOTS=carpeta para capturas)
const { chromium } = require('playwright');
const path = require('path');

const BASE = process.env.E2E_BASE || 'http://localhost:4200';
const PASS = 'Demo12345678';
const RFC_DEMO = 'EDE210101AB1';                      // EnRuta Demo SA de CV (seed:reset)
const SHOTS = process.env.E2E_SHOTS || '';
const stamp = Date.now().toString(36);
const NEG = { name: `Abarrotes Doña Mari ${stamp}`, email: `mari-${stamp}@negocio.mx`, pass: 'Negocio-Prueba-1' };
const results = [];
const step = async (name, fn) => { try { await fn(); results.push({ name, ok: true }); console.log(`  ✓ ${name}`); } catch (e) { results.push({ name, ok: false }); console.log(`  ✗ ${name}\n      ${e.message.split('\n')[0]}`); } };
const shot = async (page, n) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${n}.png`), fullPage: true }); };
const expectText = (page, t, timeout = 10000) => page.getByText(t, { exact: false }).first().waitFor({ state: 'visible', timeout });

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'es-MX', geolocation: { latitude: 25.6866, longitude: -100.3161 }, permissions: ['geolocation'] };
  const N = await (await browser.newContext(phone)).newPage();
  const A = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'es-MX' })).newPage();
  N.on('dialog', (d) => d.accept()); A.on('dialog', (d) => d.accept());
  console.log('Portal de negocios — humo E2E');

  await step('1. el negocio se registra desde el celular y queda pendiente', async () => {
    await N.goto(BASE + '/negocio/registro'); await expectText(N, 'Registra tu negocio');
    await N.fill('#r-dist', RFC_DEMO); await N.fill('#r-name', NEG.name); await N.fill('#r-contact', 'María López'); await N.fill('#r-phone', '8180000000');
    await N.fill('#r-address', 'Calle 5 #120, Monterrey'); await N.click('button:has-text("Usar mi ubicación")'); await expectText(N, '25.6866');
    await N.fill('#r-email', NEG.email); await N.fill('#r-pass', NEG.pass); await N.click('button:has-text("Enviar solicitud")');
    await N.locator('[data-testid="register-done"]').waitFor(); await expectText(N, 'lo revisará'); await shot(N, 'portal-1-registro');
  });
  await step('2. mientras está pendiente no puede entrar', async () => {
    await N.goto(BASE + '/negocio'); await N.fill('#p-email', NEG.email); await N.fill('#p-pass', NEG.pass); await N.click('button:has-text("Entrar")');
    await N.locator('.error').waitFor(); await expectText(N, 'Portal de negocios');
  });
  await step('3. el administrador ve la solicitud en Clientes y la aprueba', async () => {
    await A.goto(BASE + '/'); await expectText(A, 'Inicia sesión'); await A.fill('input[name="loginEmail"]', 'demo@enruta.mx'); await A.fill('input[name="loginPassword"]', PASS);
    await A.click('button[type="submit"]:has-text("Entrar")'); await expectText(A, 'Torre de control');
    await A.click('.nav-item:has-text("Clientes")'); const req = A.locator(`[data-request="${NEG.name}"]`); await req.waitFor(); await shot(A, 'portal-2-solicitud');
    await req.locator('button:has-text("Aprobar")').click(); await expectText(A, 'ya puede entrar al portal');
  });
  await step('4. el negocio entra, pide dos productos y luego «pide más» sobre el mismo pedido', async () => {
    await N.click('button:has-text("Entrar")'); await N.locator('nav.tabs').waitFor(); await expectText(N, NEG.name);
    const first = N.locator('ul.catalog li').first(); const p1 = (await first.getAttribute('data-product'));
    await first.locator('button[aria-label^="Sumar"]').click(); await first.locator('button[aria-label^="Sumar"]').click();
    await N.fill('#p-notes', 'Antes de las 9'); await N.click('button:has-text("Enviar pedido")'); await expectText(N, 'Pedido enviado');
    await N.locator('[data-testid="open-order"]').waitFor(); await expectText(N, `2 × ${p1}`);
    await N.locator('ul.catalog li').nth(1).locator('button[aria-label^="Sumar"]').click(); await N.click('button:has-text("Agregar a mi pedido")'); await expectText(N, 'agregamos los productos');
    await shot(N, 'portal-3-pedir');
  });
  await step('5. Pedidos y entregas muestra el pedido; el administrador lo ve con origen portal', async () => {
    await N.click('nav.tabs button:has-text("Pedidos y entregas")'); await expectText(N, 'Por entregar'); await expectText(N, 'desde el portal'); await shot(N, 'portal-4-pedidos');
    const orders = await A.evaluate(async () => (await fetch('/api/orders', { headers: { 'X-EnRuta-Client': 'web' } })).json());
    if (!orders.some((o) => o.clientName === NEG.name.split(' ').slice(0, 3).join(' ') || o.origin === 'PORTAL')) throw new Error('el administrador no ve el pedido del portal');
  });
  await step('6. Mi cuenta: actualiza sus datos y se guardan en PostgreSQL', async () => {
    await N.click('nav.tabs button:has-text("Mi cuenta")'); await N.locator('#c-address').waitFor();
    await N.fill('#c-address', 'Av. Juárez 200, Monterrey'); await N.fill('#c-rfc', 'LOPM800101AB1'); await N.click('button:has-text("Guardar cambios")'); await expectText(N, 'Tus datos se guardaron');
    await N.reload(); await N.click('nav.tabs button:has-text("Mi cuenta")');
    await N.waitForFunction(() => document.querySelector('#c-address')?.value === 'Av. Juárez 200, Monterrey', null, { timeout: 10000 }).catch(() => { throw new Error('no persistió'); });
    await shot(N, 'portal-5-cuenta');
  });
  await step('7. si el negocio entra por el login del panel, va directo a su portal', async () => {
    const P = await (await browser.newContext({ locale: 'es-MX' })).newPage();
    await P.goto(BASE + '/'); await P.fill('input[name="loginEmail"]', NEG.email); await P.fill('input[name="loginPassword"]', NEG.pass); await P.click('button[type="submit"]:has-text("Entrar")');
    await P.waitForURL(/\/negocio$/, { timeout: 10000 }); await P.locator('nav.tabs').waitFor();
  });

  await browser.close();
  const ok = results.filter((r) => r.ok).length; console.log(`\n${ok}/${results.length} pasos correctos`);
  process.exit(ok === results.length ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
