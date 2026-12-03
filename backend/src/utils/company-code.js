'use strict';
const crypto = require('crypto');

// Sin 0/O ni 1/I/L: el código se dicta y se teclea en un teléfono.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PREFIX = 'ENR-';

/** Código de empresa aleatorio `ENR-XXXX` (31^4 ≈ 923 mil combinaciones; la unicidad la garantiza quien lo inserta con reintentos). */
function generateCompanyCode(randomInt = crypto.randomInt) {
  let s = ''; for (let i = 0; i < 4; i += 1) s += ALPHABET[randomInt(0, ALPHABET.length)];
  return PREFIX + s;
}

/** Acepta mayúsculas/minúsculas, espacios y con o sin guion (`enr ab12`, `ENRAB12`, `ENR-AB12`) → `ENR-AB12`; null si no tiene la forma. */
function normalizeCompanyCode(input) {
  const raw = String(input ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const m = /^ENR([A-Z0-9]{4})$/.exec(raw);
  return m ? PREFIX + m[1] : (/^[A-Z0-9]{3,12}$/.test(raw) && raw.length >= 5 ? raw : null);   // códigos históricos/personalizados sin prefijo
}

const validPin = (pin) => typeof pin === 'string' && /^\d{4}$/.test(pin);
/** PIN aleatorio de 4 dígitos sin patrones triviales (0000, 1111, 1234, 4321…). */
function generatePin(randomInt = crypto.randomInt) {
  for (;;) {
    const p = String(randomInt(0, 10000)).padStart(4, '0');
    const d = [...p].map(Number);
    const same = d.every((x) => x === d[0]); const asc = d.every((x, i) => i === 0 || x === d[i - 1] + 1); const desc = d.every((x, i) => i === 0 || x === d[i - 1] - 1);
    if (!same && !asc && !desc) return p;
  }
}
module.exports = { generateCompanyCode, normalizeCompanyCode, validPin, generatePin, ALPHABET };
