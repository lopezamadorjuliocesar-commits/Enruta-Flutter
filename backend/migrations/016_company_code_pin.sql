-- 016_company_code_pin: Código de Empresa (ENR-XXXX) + correo + PIN de 4 dígitos para el inicio de sesión de la app móvil.
-- `code` queda NULL hasta que el arranque del backend genere el de las empresas existentes (ver services/company-directory.js).
ALTER TABLE companies ADD COLUMN code TEXT;
CREATE UNIQUE INDEX companies_code_uq ON companies (upper(code));

-- PIN móvil por usuario: solo su hash (HMAC con pepper del servidor + bcrypt). `pin_version` cambia con cada PIN nuevo y con cada
-- baja: el teléfono lo compara para cerrar su sesión. Bloqueo propio (independiente del de la contraseña web).
ALTER TABLE users ADD COLUMN pin_hash TEXT;
ALTER TABLE users ADD COLUMN pin_set_at TEXT;
ALTER TABLE users ADD COLUMN pin_version BIGINT NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN pin_failed_attempts BIGINT NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN pin_last_failed_at TEXT;
ALTER TABLE users ADD COLUMN pin_locked_until TEXT;

-- Origen de la sesión: 'web' (cookie) o 'mobile' (Bearer del teléfono). Cambiar el PIN solo cierra las sesiones móviles.
ALTER TABLE sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'web';
