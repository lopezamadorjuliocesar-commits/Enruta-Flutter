'use strict';
// Datos de operador en «Mi perfil» (RFC, CURP, licencia federal SICT) y su lista para la Carta Porte.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, registerCompany, createUser } = require('./helpers');

let app; let admin; let op;
test.before(async () => {
  app = await startApp(); admin = await registerCompany(app, { name: 'Transportes Operador SA', email: 'admin@operador.mx' });
  op = await createUser(app, admin, { role: 'Repartidor', email: 'juan@operador.mx', name: 'Juan Pérez' });
});
test.after(async () => { await app.stop(); await app.cleanup(); });

test('el operador captura y corrige sus datos; la vigencia de la licencia se calcula con el reloj del servidor', async () => {
  assert.equal((await op.client.get('/api/profile/operator')).body.licenseStatus, 'SIN_DATOS');
  assert.equal((await op.client.put('/api/profile/operator', { rfc: 'MAL' })).body.code, 'RFC_INVALID');
  assert.equal((await op.client.put('/api/profile/operator', { curp: 'XXXX' })).body.code, 'CURP_INVALID');
  assert.equal((await op.client.put('/api/profile/operator', { licenseType: 'Z' })).body.code, 'LICENSE_TYPE_INVALID');
  assert.equal((await op.client.put('/api/profile/operator', { licenseExpiresAt: '31/12/2027' })).body.code, 'LICENSE_EXPIRY_INVALID');
  const ok = await op.client.put('/api/profile/operator', { rfc: 'peja800101ab1', curp: 'PEJA800101HNLRRN09', licenseNumber: 'nl1234567', licenseType: 'b', licenseExpiresAt: '2026-12-05' });
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual([ok.body.rfc, ok.body.curp, ok.body.licenseNumber, ok.body.licenseType, ok.body.licenseStatus], ['PEJA800101AB1', 'PEJA800101HNLRRN09', 'NL1234567', 'B', 'POR_VENCER']);   // reloj de pruebas: 2026-11-17
  assert.equal((await op.client.put('/api/profile/operator', { licenseExpiresAt: '2026-11-01' })).body.licenseStatus, 'VENCIDA');
  assert.equal((await op.client.put('/api/profile/operator', { licenseExpiresAt: '2028-01-31' })).body.licenseStatus, 'VIGENTE');
  assert.equal((await op.client.put('/api/profile/operator', { curp: '' })).body.curp, null, 'vaciar un campo lo borra');
});

test('Carta Porte: el administrador lista a los operadores con sus datos; el repartidor no puede', async () => {
  const list = (await admin.client.get('/api/operators')).body;
  assert.deepEqual(list.map((o) => [o.name, o.rfc, o.licenseNumber]), [['Juan Pérez', 'PEJA800101AB1', 'NL1234567']], 'solo usuarios que entregan');
  assert.equal((await op.client.get('/api/operators')).status, 403);
});
