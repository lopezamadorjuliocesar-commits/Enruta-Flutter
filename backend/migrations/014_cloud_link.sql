-- 014_cloud_link: vinculación QR y sincronización móvil en la nube (web y móvil en redes distintas, solo contra la API pública + PostgreSQL).
-- Rol que asumirá el dispositivo que escanee el QR (el token ya guarda empresa, vigencia `expires_at` y estado por `used_at`).
ALTER TABLE device_link_tokens ADD COLUMN role TEXT NOT NULL DEFAULT 'Repartidor';

-- Bandeja de operaciones de la app Flutter (offline-first): cada operación llega con su Idempotency-Key, se guarda una sola vez
-- por empresa y queda disponible para todos los clientes (web/móvil) sin importar la red desde la que se envió.
CREATE TABLE sync_operations (
  id                TEXT PRIMARY KEY,
  company_id        TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  device_id         TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  idempotency_key   TEXT NOT NULL,
  entity            TEXT NOT NULL,
  type              TEXT NOT NULL,
  depends_on        TEXT,
  payload           TEXT NOT NULL,
  client_created_at TEXT,
  received_at       TEXT NOT NULL
);
CREATE UNIQUE INDEX sync_operations_idem_uq ON sync_operations (company_id, idempotency_key);
CREATE INDEX sync_operations_company_idx ON sync_operations (company_id, received_at);
