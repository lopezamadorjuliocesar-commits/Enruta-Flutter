'use strict';
// Utilidades comunes de las pruebas E2E de EnRuta (Playwright).
const { chromium, devices } = require('playwright');
const WEB = process.env.WEB || 'http://localhost:4200';
// Si defines FB_AUTH_EMU (p. ej. http://127.0.0.1:9099), Firebase Auth se sirve desde el emulador; si no, se usa tu proyecto real.
const EMU = process.env.FB_AUTH_EMU || '';

const PERFILES = {
  android: { ...devices['Pixel 7'], etiqueta: 'Android · Pixel 7 (Chrome)' },
  ios: { ...devices['iPhone 15'], etiqueta: 'iOS · iPhone 15 (perfil Safari, motor Chromium)' },
  web: { viewport: { width: 1440, height: 900 }, etiqueta: 'Web · escritorio 1440×900' },
};

/** Abre un contexto con el perfil del dispositivo; las llamadas a Firebase Auth se sirven desde el emulador local. */
async function abrir(browser, perfil, extra = {}) {
  const { etiqueta, defaultBrowserType, ...opts } = PERFILES[perfil];
  const ctx = await browser.newContext({ ...opts, locale: 'es-MX', timezoneId: 'America/Mexico_City', ...extra });
  if (EMU) await ctx.route(/https:\/\/(identitytoolkit|securetoken)\.googleapis\.com\/.*/, async (route) => {
    const req = route.request();
    const url = req.url().replace('https://', `${EMU}/`);
    const resp = await route.fetch({ url });
    await route.fulfill({ response: resp });
  });
  const page = await ctx.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/firestore\.googleapis|ERR_TUNNEL|Failed to load resource.*(tile|osm)/i.test(m.text())) errores.push('console: ' + m.text().slice(0, 200)); });
  page.on('response', (r) => { if (r.url().includes('/api/v1/') && r.status() >= 400) errores.push(`http ${r.status()} ${r.request().method()} ${r.url().replace(/^.*\/api\/v1/, '')}`); });
  return { ctx, page, errores, etiqueta };
}

async function login(page, rol, usuario) {
  await page.goto(`${WEB}/#/m/login`);
  await page.getByRole('radio', { name: rol === 'negocio' ? 'Negocio' : 'Repartidor' }).click();
  await page.locator('#empresa').fill('distribuidora-norte');
  await page.locator('#empresa ~ input, input[placeholder="operador"], input[placeholder="usuario del negocio"]').first().fill(usuario);
  await page.locator('#pin').fill('1234');
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((u) => !u.hash.includes('/m/login'), { timeout: 15000 });
}

const pasos = [];
let fallos = 0;
async function paso(nombre, fn) {
  try { const extra = await fn(); pasos.push(`✓ ${nombre}${extra ? ' — ' + extra : ''}`); console.log(`  ✓ ${nombre}${extra ? ' — ' + extra : ''}`); }
  catch (e) { fallos++; pasos.push(`✗ ${nombre} — ${e.message.split('\n')[0]}`); console.log(`  ✗ ${nombre} — ${e.message.split('\n').slice(0, 3).join(' | ')}`); }
}

module.exports = { chromium, abrir, login, paso, pasos, WEB, fallos: () => fallos };
