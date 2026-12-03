-- 017_vehicles: módulo de Vehículos (ficha completa). La placa y la descripción ya existían; el conductor y el dispositivo se enlazan
-- (vehicles.driver_id; devices.vehicle_id ya existía). Estado de la unidad: Activo | En ruta | Mantenimiento | Inactivo.
ALTER TABLE vehicles ADD COLUMN brand           TEXT;
ALTER TABLE vehicles ADD COLUMN model           TEXT;
ALTER TABLE vehicles ADD COLUMN year            BIGINT;
ALTER TABLE vehicles ADD COLUMN kind            TEXT;
ALTER TABLE vehicles ADD COLUMN capacity_kg     DOUBLE PRECISION;
ALTER TABLE vehicles ADD COLUMN capacity_m3     DOUBLE PRECISION;
ALTER TABLE vehicles ADD COLUMN economic_number TEXT;
ALTER TABLE vehicles ADD COLUMN status          TEXT NOT NULL DEFAULT 'Activo' CHECK (status IN ('Activo','En ruta','Mantenimiento','Inactivo'));
ALTER TABLE vehicles ADD COLUMN driver_id       TEXT REFERENCES drivers(id) ON DELETE SET NULL;
ALTER TABLE vehicles ADD COLUMN updated_at      TEXT;
CREATE UNIQUE INDEX vehicles_company_econ_uq ON vehicles (company_id, upper(economic_number)) WHERE economic_number IS NOT NULL;
CREATE INDEX vehicles_driver_idx ON vehicles (company_id, driver_id);
