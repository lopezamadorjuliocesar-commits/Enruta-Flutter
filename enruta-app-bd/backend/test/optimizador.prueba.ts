// Prueba del optimizador (sin red ni base de datos): npm test
import assert from 'node:assert/strict';
import { aproximado, optimizarRuta } from '../src/services/optimizador';

const inicio = { lat: 19.1795, lng: -96.1298 };
const paradas = [
  { clave: 'a', ubicacion: { lat: 19.2032, lng: -96.1371 } },
  { clave: 'b', ubicacion: { lat: 19.1845, lng: -96.1452 } },
  { clave: 'c', ubicacion: { lat: 19.1907, lng: -96.1418 } },
];
// Respuesta simulada del servicio "trip" de OSRM: inicio → b → c → a → inicio
const respuesta = {
  code: 'Ok',
  waypoints: [{ waypoint_index: 0, trips_index: 0 }, { waypoint_index: 3, trips_index: 0 }, { waypoint_index: 1, trips_index: 0 }, { waypoint_index: 2, trips_index: 0 }],
  trips: [{
    distance: 10000, duration: 1500,
    legs: [{ distance: 2000, duration: 300 }, { distance: 1500, duration: 250 }, { distance: 3500, duration: 500 }, { distance: 3000, duration: 450 }],
    geometry: { type: 'LineString', coordinates: [[-96.1298, 19.1795], [-96.1452, 19.1845], [-96.1418, 19.1907], [-96.1371, 19.2032], [-96.133, 19.19], [-96.1298, 19.1795]] },
  }],
};
let urlPedida = '';
const fetchOk = (async (url: string) => { urlPedida = url; return { ok: true, status: 200, json: async () => respuesta }; }) as unknown as typeof fetch;

(async () => {
  const r = await optimizarRuta(paradas, { osrmUrl: 'http://osrm.local/', inicio, regresar: true, fetchImpl: fetchOk });
  assert.equal(r.metodo, 'OSRM');
  assert.deepEqual(r.orden, ['b', 'c', 'a']);
  assert.deepEqual(r.tramos.map((t) => t.distanciaM), [2000, 1500, 3500]);
  assert.deepEqual(r.regreso, { distanciaM: 3000, duracionS: 450 });
  assert.equal(r.distanciaTotalM, 10000);
  assert.ok(urlPedida.startsWith('http://osrm.local/trip/v1/driving/-96.129800,19.179500;'));
  assert.ok(urlPedida.includes('roundtrip=true&source=first'));

  const sinRegreso = await optimizarRuta(paradas, { osrmUrl: 'http://osrm.local', inicio, regresar: false, fetchImpl: fetchOk });
  assert.equal(sinRegreso.regreso, null);
  assert.equal(sinRegreso.distanciaTotalM, 7000);
  assert.deepEqual(sinRegreso.geometria[sinRegreso.geometria.length - 1], { lat: 19.2032, lng: -96.1371 });

  const fetchFalla = (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch;
  const r2 = await optimizarRuta(paradas, { osrmUrl: 'http://x', inicio, regresar: true, fetchImpl: fetchFalla });
  assert.equal(r2.metodo, 'APROXIMADO');
  assert.ok(r2.aviso?.includes('APROXIMADO'));

  const fetchNoRoute = (async () => ({ ok: true, status: 200, json: async () => ({ code: 'NoTrips' }) })) as unknown as typeof fetch;
  assert.equal((await optimizarRuta(paradas, { osrmUrl: 'http://x', inicio, regresar: true, fetchImpl: fetchNoRoute })).metodo, 'APROXIMADO');

  const linea = [5, 1, 3, 2, 4].map((k) => ({ clave: String(k), ubicacion: { lat: 19.18 + k * 0.01, lng: -96.13 } }));
  assert.deepEqual(aproximado(linea, { inicio: { lat: 19.18, lng: -96.13 }, regresar: false }).orden, ['1', '2', '3', '4', '5']);
  console.log('OK optimizador: todas las verificaciones pasaron');
})().catch((e) => { console.error(e); process.exit(1); });
