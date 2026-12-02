'use strict';
// Datos de operador (RFC, CURP y licencia federal SICT) en «Mi perfil»; Carta Porte los usa para la figura de transporte.
const { unprocessable } = require('../utils/errors');
const { makeAudit } = require('./context');

const RFC_FISICA = /^[A-ZÑ&]{4}\d{6}[A-Z0-9]{3}$/;
const CURP = /^[A-Z][AEIOUX][A-Z]{2}\d{6}[HM][A-Z]{2}[B-DF-HJ-NP-TV-Z]{3}[A-Z0-9]\d$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

function createOperatorService({ store, clock }) {
  const audit = makeAudit(clock);
  /** VIGENTE, POR_VENCER (≤ 30 días), VENCIDA o SIN_DATOS. */
  const licenseStatus = (expires) => {
    if (!expires) return 'SIN_DATOS';
    const days = Math.floor((Date.parse(`${expires}T23:59:59Z`) - clock()) / DAY_MS);
    return days < 0 ? 'VENCIDA' : days <= 30 ? 'POR_VENCER' : 'VIGENTE';
  };
  const dto = (u) => ({ userId: u.id, name: u.name, email: u.email, phone: u.phone, rfc: u.rfc, curp: u.curp, licenseNumber: u.license_number, licenseType: u.license_type, licenseExpiresAt: u.license_expires_at, licenseStatus: licenseStatus(u.license_expires_at) });
  const clean = (v) => (v === undefined ? undefined : v === null || String(v).trim() === '' ? null : String(v).trim().toUpperCase());

  return {
    async mine(ctx) { return store.read(async (r) => dto(await r.users.get(ctx.companyId, ctx.userId))); },
    async update(ctx, b = {}) {
      const p = { rfc: clean(b.rfc), curp: clean(b.curp), license_number: clean(b.licenseNumber), license_type: clean(b.licenseType), license_expires_at: b.licenseExpiresAt === undefined ? undefined : (String(b.licenseExpiresAt || '').trim() || null) };
      if (p.rfc && !RFC_FISICA.test(p.rfc)) throw unprocessable('El RFC de persona física tiene 13 caracteres (4 letras, 6 dígitos de fecha y 3 de homoclave).', 'RFC_INVALID');
      if (p.curp && !CURP.test(p.curp)) throw unprocessable('La CURP no tiene un formato válido (18 caracteres).', 'CURP_INVALID');
      if (p.license_number && !/^[A-Z0-9-]{5,16}$/.test(p.license_number)) throw unprocessable('El número de licencia debe tener de 5 a 16 letras o dígitos.', 'LICENSE_INVALID');
      if (p.license_type && !['A', 'B', 'C', 'D', 'E', 'F'].includes(p.license_type)) throw unprocessable('El tipo de licencia federal es A, B, C, D, E o F.', 'LICENSE_TYPE_INVALID');
      if (p.license_expires_at && (!DAY.test(p.license_expires_at) || Number.isNaN(Date.parse(p.license_expires_at)))) throw unprocessable('La vigencia debe ser una fecha AAAA-MM-DD.', 'LICENSE_EXPIRY_INVALID');
      const patch = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined));
      return store.tx(async (r) => {
        if (Object.keys(patch).length) await r.users.update(ctx.companyId, ctx.userId, patch);
        await audit(r, ctx, 'profile.operator_updated', { entity: 'user', entityId: ctx.userId, detail: { fields: Object.keys(patch) } });
        return dto(await r.users.get(ctx.companyId, ctx.userId));
      });
    },
    /** Operadores de la empresa (usuarios que entregan) con sus datos, para llenar la Carta Porte. */
    async list(ctx) {
      return store.read(async (r) => {
        const out = [];
        for (const u of await r.users.list(ctx.companyId)) {
          if (u.status !== 'ACTIVE' || u.client_id) continue;
          const perms = await r.users.permissionsOf(u.id);
          if (!perms.includes('deliveries.execute') || perms.includes('users.manage')) continue;   // operadores, no administradores
          out.push(dto(u));
        }
        return out;
      });
    },
  };
}
module.exports = { createOperatorService };
