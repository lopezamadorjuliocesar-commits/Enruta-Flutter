-- CreateEnum
CREATE TYPE "EstadoPedido" AS ENUM ('SOLICITADO', 'PROGRAMADO', 'CANCELADO');

-- AlterEnum
ALTER TYPE "OrigenPedido" ADD VALUE 'APP_NEGOCIO';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "TipoAlerta" ADD VALUE 'REGISTRO_NEGOCIO';
ALTER TYPE "TipoAlerta" ADD VALUE 'PEDIDO_CLIENTE';

-- AlterTable
ALTER TABLE "Cliente" ADD COLUMN     "codigoPostal" TEXT,
ADD COLUMN     "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "email" TEXT,
ADD COLUMN     "registroPendiente" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "rfc" TEXT;

-- AlterTable
ALTER TABLE "ConfiguracionEmpresa" ADD COLUMN     "bodegaCodigoPostal" TEXT,
ADD COLUMN     "bodegaDireccion" TEXT,
ADD COLUMN     "bodegaLat" DOUBLE PRECISION,
ADD COLUMN     "bodegaLng" DOUBLE PRECISION,
ADD COLUMN     "horaSalida" TEXT NOT NULL DEFAULT '08:00',
ADD COLUMN     "minutosServicio" INTEGER NOT NULL DEFAULT 10;

-- AlterTable
ALTER TABLE "Empresa" ADD COLUMN     "codigoPostal" TEXT,
ADD COLUMN     "razonSocial" TEXT,
ADD COLUMN     "regimenFiscal" TEXT,
ADD COLUMN     "rfc" TEXT;

-- AlterTable
ALTER TABLE "Pedido" ADD COLUMN     "estado" "EstadoPedido" NOT NULL DEFAULT 'PROGRAMADO';

-- AlterTable
ALTER TABLE "Producto" ADD COLUMN     "claveProdServSat" TEXT,
ADD COLUMN     "claveUnidadSat" TEXT NOT NULL DEFAULT 'XBX',
ADD COLUMN     "pesoKgCaja" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Unidad" ADD COLUMN     "anioModelo" INTEGER,
ADD COLUMN     "aseguradoraRespCivil" TEXT,
ADD COLUMN     "configVehicular" TEXT,
ADD COLUMN     "numPermisoSict" TEXT,
ADD COLUMN     "permisoSict" TEXT,
ADD COLUMN     "pesoBrutoVehicularTon" DOUBLE PRECISION,
ADD COLUMN     "polizaRespCivil" TEXT,
ADD COLUMN     "polizaVigencia" DATE;

-- AlterTable
ALTER TABLE "Usuario" ADD COLUMN     "curp" TEXT,
ADD COLUMN     "domicilio" TEXT,
ADD COLUMN     "licenciaNumero" TEXT,
ADD COLUMN     "licenciaTipo" TEXT,
ADD COLUMN     "licenciaVigencia" DATE,
ADD COLUMN     "rfc" TEXT,
ADD COLUMN     "telefono" TEXT;

-- CreateTable
CREATE TABLE "CartaPorte" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "rutaId" TEXT NOT NULL,
    "idCcp" TEXT NOT NULL,
    "folioSimulado" TEXT NOT NULL,
    "datos" JSONB NOT NULL,
    "emitidaEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "emitidaPorId" TEXT NOT NULL,

    CONSTRAINT "CartaPorte_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CartaPorte_rutaId_key" ON "CartaPorte"("rutaId");

-- CreateIndex
CREATE UNIQUE INDEX "CartaPorte_idCcp_key" ON "CartaPorte"("idCcp");

-- CreateIndex
CREATE INDEX "Pedido_empresaId_estado_idx" ON "Pedido"("empresaId", "estado");

-- AddForeignKey
ALTER TABLE "CartaPorte" ADD CONSTRAINT "CartaPorte_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CartaPorte" ADD CONSTRAINT "CartaPorte_rutaId_fkey" FOREIGN KEY ("rutaId") REFERENCES "Ruta"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CartaPorte" ADD CONSTRAINT "CartaPorte_emitidaPorId_fkey" FOREIGN KEY ("emitidaPorId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
