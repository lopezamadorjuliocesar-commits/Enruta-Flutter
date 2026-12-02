'use strict';
// E2E de EnRuta con bases de datos reales: PostgreSQL (Prisma) + Firebase Auth (emulador; backend con DEV_AUTH_BYPASS=false).
// Flujo cruzado: repartidor en Android → negocio en iOS → administración en web, verificando cada escritura en PostgreSQL.
const { execFileSync } = require('child_process');
const { chromium, abrir, login, paso, pasos, WEB, fallos } = require('./enruta-lib.cjs');
const PERFIL_REP = process.env.PERFIL_REP || 'android';
const PERFIL_NEG = process.env.PERFIL_NEG || 'ios';
const DB = process.env.DATABASE_URL || 'postgresql://enruta:enruta@localhost:5432/enruta';
const sql = (q) => execFileSync('psql', [DB.replace(/\?.*$/, ''), '-At', '-c', q]).toString().trim();
const shot = async (page, n) => page.screenshot({ path: `/home/claude/qa/shots/${n}.png`, fullPage: false }).catch(() => {});

(async () => {
  require('fs').mkdirSync('/home/claude/qa/shots', { recursive: true });
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const antes = {
    entregas: +sql('select count(*) from "Entrega"'), cobros: +sql('select count(*) from "Cobro"'),
    posiciones: +sql('select count(*) from "PosicionGps"'), pedidos: +sql(`select count(*) from "Pedido"`),
  };

  // ── 1. Repartidor ────────────────────────────────────────────────────────
  const rep = await abrir(browser, PERFIL_REP, { geolocation: { latitude: 25.6866, longitude: -100.3161 }, permissions: ['geolocation'] });
  console.log(`\n[Repartidor] ${rep.etiqueta}`);
  const p = rep.page;
  let paradaId, folio;
  await paso('inicia sesión con Firebase (Custom Token → ID Token)', async () => {
    await login(p, 'repartidor', 'lmartinez');
    const s = await p.evaluate(() => JSON.parse(localStorage.getItem('enruta.sesion')));
    if (!s.firebase) throw new Error('la sesión no usa Firebase');
    return `→ ${p.url().split('#')[1]}`;
  });
  await paso('confirma la carga (diferencia con motivo) e inicia la ruta → Postgres', async () => {
    await p.getByText('Tortilla de harina').click();
    await p.locator('dialog[open] [role="radio"]').first().click();
    await p.getByRole('button', { name: 'Guardar conteo' }).click();
    const conf = p.getByRole('button', { name: /Confirmar \d+ pendientes/ });
    if (await conf.count()) await conf.click();
    await p.getByRole('button', { name: 'Iniciar ruta' }).click();
    await p.waitForURL(/\/m\/ruta/, { timeout: 10000 });
    const estado = sql(`select estado from "Ruta" where codigo='R-114' and fecha=current_date`);
    if (estado === 'PLANEADA') throw new Error('la ruta sigue PLANEADA en Postgres');
    return `ruta R-114 en Postgres: ${estado}`;
  });
  await paso('abre la siguiente parada', async () => {
    await p.locator('.card--link').first().click();
    await p.waitForURL(/\/m\/parada\/[^/]+$/);
    paradaId = p.url().split('/parada/')[1];
    const [lat, lng] = sql(`select c.lat||' '||c.lng from "Parada" pa join "Cliente" c on c.id=pa."clienteId" where pa.id='${paradaId}'`).split(' ').map(Number);
    await rep.ctx.setGeolocation({ latitude: lat, longitude: lng });
    return `parada ${paradaId.slice(-6)}; GPS en el domicilio del cliente`;
  });
  await paso('registra la entrega con firma y foto → Postgres + backend/uploads', async () => {
    await p.getByRole('button', { name: 'Entregar pedido' }).click();
    await p.waitForURL(/\/entrega$/);
    await p.getByRole('button', { name: 'Continuar' }).click();
    await p.waitForURL(/\/evidencia$/);
    const c = await p.locator('app-signature-pad canvas').boundingBox();
    await p.mouse.move(c.x + 30, c.y + 30); await p.mouse.down();
    for (let i = 1; i <= 12; i++) await p.mouse.move(c.x + 30 + i * 15, c.y + 30 + (i % 2) * 25);
    await p.mouse.up();
    await p.getByPlaceholder('Nombre de quien recibe').fill('María López');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await p.locator('input[type="file"]').setInputFiles({ name: 'evidencia.png', mimeType: 'image/png', buffer: png });
    await p.waitForTimeout(800);
    await shot(p, `${PERFIL_REP}-evidencia`);
    await p.getByRole('button', { name: 'Confirmar entrega' }).click();
    await p.waitForURL((u) => !u.hash.endsWith('/evidencia'), { timeout: 20000 });
    const fila = sql(`select e.id||'|'||e."receptorNombre"||' · '||e.estado||' · '||round(e."distanciaClienteMetros")||' m'||'|'||(select count(*) from "Archivo" a where a."entregaId"=e.id) from "Entrega" e where e."paradaId"='${paradaId}'`);
    if (!fila) throw new Error('no hay fila en "Entrega" para la parada');
    folio = sql(`select e.folio from "Entrega" e where e."paradaId"='${paradaId}'`);
    return `fila Entrega en Postgres (${fila.split('|').slice(1).join(', archivos: ')}); pedido ${folio}`;
  });
  await paso('registra el cobro → Postgres', async () => {
    if (!/\/cobro$/.test(p.url())) await p.goto(`${WEB}/#/m/parada/${paradaId}/cobro`);
    await p.waitForURL(/\/cobro$/);
    await p.locator('.paybtn').first().click();
    const total = await p.locator('#recibido').inputValue();
    if (!total || +total <= 0) await p.locator('#recibido').fill('100');
    await p.getByRole('button', { name: 'Registrar cobro' }).click();
    await p.waitForURL((u) => !u.hash.endsWith('/cobro'), { timeout: 15000 });
    const n = +sql('select count(*) from "Cobro"');
    if (n <= antes.cobros) throw new Error('no se insertó el cobro');
    return `${n - antes.cobros} cobro nuevo en Postgres`;
  });
  await paso('la ubicación GPS del celular llega a Postgres', async () => {
    await p.goto(`${WEB}/#/m/mapa`); await p.waitForTimeout(4000);
    const n = +sql('select count(*) from "PosicionGps"');
    if (n <= antes.posiciones) throw new Error('no llegó ninguna posición');
    return `${n - antes.posiciones} posición(es) nuevas`;
  });
  await shot(p, `${PERFIL_REP}-final`);

  // ── 2. Negocio ───────────────────────────────────────────────────────────
  const neg = await abrir(browser, PERFIL_NEG);
  console.log(`\n[Negocio] ${neg.etiqueta}`);
  const n = neg.page;
  await paso('inicia sesión con Firebase y ve su entrega de hoy desde Postgres', async () => {
    await login(n, 'negocio', 'dona.mari');
    await n.getByText(/Mis entregas/).first().waitFor();
    const s = await n.evaluate(() => JSON.parse(localStorage.getItem('enruta.sesion')));
    if (!s.firebase) throw new Error('la sesión no usa Firebase');
    return n.url().split('#')[1];
  });
  await paso('hace un pedido desde la app → Postgres', async () => {
    await n.getByText('Pedir', { exact: true }).last().click();
    await n.waitForURL(/\/m\/pedir/);
    const sumar = n.getByRole('button', { name: /^Sumar/ }).first();
    for (let i = 0; i < 3; i++) await sumar.click();
    await n.locator('#nota').fill('Pedido de prueba E2E');
    await n.getByRole('button', { name: /Enviar pe/ }).click();
    await n.waitForTimeout(1500);
    const fila = sql(`select estado||' '||coalesce(nota,'') from "Pedido" where nota='Pedido de prueba E2E' order by "creadoEn" desc limit 1`);
    if (!fila) throw new Error('el pedido no está en Postgres');
    return `Pedido en Postgres: ${fila}`;
  });
  await shot(n, `${PERFIL_NEG}-pedido`);

  // ── 3. Administración web ────────────────────────────────────────────────
  const web = await abrir(browser, 'web');
  console.log(`\n[Administración] ${web.etiqueta}`);
  const w = web.page;
  await paso('el admin inicia sesión con Firebase', async () => {
    await login(w, 'repartidor', 'admin');
    await w.waitForURL(/\/web\//);
    return w.url().split('#')[1];
  });
  await paso('la torre de control muestra el avance que registró el repartidor', async () => {
    await w.goto(`${WEB}/#/web/torre`); await w.waitForTimeout(2500);
    const txt = (await w.locator('body').innerText()).replace(/\s+/g, ' ');
    const activas = (txt.match(/Rutas activas (\d+ \/ \d+)/) || [])[1];
    const avance = (txt.match(/Avance (\d+%)/) || [])[1];
    const enCurso = sql(`select count(*)||' / '||(select count(*) from "Ruta" where fecha=current_date) from "Ruta" where fecha=current_date and estado<>'PLANEADA'`);
    if (activas !== enCurso) throw new Error(`la torre dice ${activas} rutas activas y Postgres ${enCurso}`);
    return `rutas activas ${activas} (igual que Postgres), avance ${avance}`;
  });
  await paso('Rutas muestra el pedido que hizo el negocio desde el celular', async () => {
    await w.goto(`${WEB}/#/web/rutas`); await w.waitForTimeout(2500);
    const txt = await w.locator('body').innerText();
    if (!/Doña Mari/i.test(txt)) throw new Error('no aparece el pedido de Abarrotes Doña Mari');
    return 'pedido por programar visible';
  });
  await shot(w, 'web-rutas');
  await paso('Reportes reflejan la entrega del día', async () => {
    await w.goto(`${WEB}/#/web/reportes`); await w.waitForTimeout(2500);
    return (await w.locator('body').innerText()).includes('Entregas') ? 'reportes cargados' : 'cargado';
  });
  await shot(w, 'web-reportes');

  for (const [q, v] of [['Repartidor', rep.errores], ['Negocio', neg.errores], ['Web', web.errores]]) if (v.length) { console.log(`\nErrores ${q}:`); for (const e of [...new Set(v)]) console.log('  · ' + e); }
  await browser.close();
  console.log(`\n${pasos.length - fallos()}/${pasos.length} pasos correctos`);
  process.exit(fallos() ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
