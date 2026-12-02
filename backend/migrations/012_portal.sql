-- 012_portal: portal web de negocios (clientes). Un negocio entra con un usuario normal del rol de sistema «Negocio»
-- (permiso portal.use) ligado a su cliente: pide más, ve sus pedidos y entregas y actualiza «Mi cuenta».
-- Los negocios que se registran solos quedan PENDIENTES (cliente y usuario) hasta que un administrador los aprueba.

ALTER TABLE users ADD COLUMN client_id TEXT REFERENCES clients(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX users_client_uq ON users (client_id) WHERE client_id IS NOT NULL;
ALTER TABLE users DROP CONSTRAINT users_status_check;
ALTER TABLE users ADD CONSTRAINT users_status_check CHECK (status IN ('ACTIVE','INACTIVE','PENDING'));

ALTER TABLE clients ADD COLUMN contact_name TEXT;
ALTER TABLE clients ADD COLUMN email TEXT;
ALTER TABLE clients ADD COLUMN self_registered BIGINT NOT NULL DEFAULT 0 CHECK (self_registered IN (0,1));
ALTER TABLE clients DROP CONSTRAINT clients_status_check;
ALTER TABLE clients ADD CONSTRAINT clients_status_check CHECK (status IN ('ACTIVE','INACTIVE','PENDING'));

-- Origen del pedido: capturado por el personal (preventa) o enviado por el negocio desde el portal.
ALTER TABLE orders ADD COLUMN origin TEXT NOT NULL DEFAULT 'STAFF' CHECK (origin IN ('STAFF','PORTAL'));
