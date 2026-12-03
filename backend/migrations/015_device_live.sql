-- 015_device_live: última posición GPS reportada por cada dispositivo móvil vinculado (la torre de control la muestra por dispositivo
-- mientras la app no tenga ruta del servidor). PostgreSQL es la fuente de verdad; Firestore es solo la réplica en tiempo real.
CREATE TABLE device_positions (
  device_id   TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  company_id  TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  lat         DOUBLE PRECISION NOT NULL,
  lng         DOUBLE PRECISION NOT NULL,
  accuracy_m  DOUBLE PRECISION,
  speed_mps   DOUBLE PRECISION,
  heading     DOUBLE PRECISION,
  recorded_at TEXT NOT NULL,
  received_at TEXT NOT NULL
);
CREATE INDEX device_positions_company_idx ON device_positions (company_id);
