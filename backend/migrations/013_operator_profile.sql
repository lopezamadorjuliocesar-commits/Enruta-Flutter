-- 013_operator_profile: datos del operador en «Mi perfil» (traído de enruta-app-bd) para la Carta Porte y el control SICT.
-- Los captura cada operador; Carta Porte los usa para llenar la figura de transporte (TipoFigura 01).
ALTER TABLE users ADD COLUMN rfc TEXT;
ALTER TABLE users ADD COLUMN curp TEXT;
ALTER TABLE users ADD COLUMN license_number TEXT;
ALTER TABLE users ADD COLUMN license_type TEXT CHECK (license_type IS NULL OR license_type IN ('A','B','C','D','E','F'));
ALTER TABLE users ADD COLUMN license_expires_at TEXT;
