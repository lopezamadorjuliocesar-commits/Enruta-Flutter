-- CreateEnum
CREATE TYPE "Rol" AS ENUM ('REPARTIDOR', 'NEGOCIO', 'SUPERVISOR', 'ADMIN');

-- CreateEnum
CREATE TYPE "TipoMotivo" AS ENUM ('DIFERENCIA_PRODUCTO', 'NO_ENTREGA', 'INCIDENCIA');

-- CreateEnum
CREATE TYPE "EstadoRuta" AS ENUM ('PLANEADA', 'EN_CURSO', 'CERRADA');

-- CreateEnum
CREATE TYPE "EstadoParada" AS ENUM ('PENDIENTE', 'ENTREGADA', 'NO_ENTREGADA');

-- CreateEnum
CREATE TYPE "OrigenPedido" AS ENUM ('PREVENTA', 'AUTOVENTA');

-- CreateEnum
CREATE TYPE "EstadoEntrega" AS ENUM ('COMPLETA', 'PARCIAL');

-- CreateEnum
CREATE TYPE "TipoArchivo" AS ENUM ('EVIDENCIA', 'FIRMA', 'INCIDENCIA');

-- CreateEnum
CREATE TYPE "FormaPago" AS ENUM ('EFECTIVO', 'TRANSFERENCIA', 'CREDITO');

-- CreateEnum
CREATE TYPE "TipoDocumento" AS ENUM ('REMISION', 'FACTURA', 'NOTA_CREDITO', 'SALDO_INICIAL');

-- CreateEnum
CREATE TYPE "EstadoDocumento" AS ENUM ('PENDIENTE', 'PARCIAL', 'PAGADO', 'CANCELADO');

-- CreateEnum
CREATE TYPE "EstadoTimbrado" AS ENUM ('NO_APLICA', 'PENDIENTE', 'TIMBRADO', 'RECHAZADO');

-- CreateEnum
CREATE TYPE "EstadoCorte" AS ENUM ('CUADRADO', 'PENDIENTE_APROBACION', 'APROBADO', 'RECHAZADO');

-- CreateEnum
CREATE TYPE "EstadoIncidencia" AS ENUM ('ABIERTA', 'EN_REVISION', 'RESUELTA');

-- CreateEnum
CREATE TYPE "TipoAlerta" AS ENUM ('RUTA_RETRASADA', 'VISITA_FUERA_DE_SITIO', 'DIFERENCIA_EFECTIVO', 'TIMBRADO_RECHAZADO', 'DISPOSITIVO_SIN_SINCRONIZAR', 'INCIDENCIA_CLIENTE');

-- CreateEnum
CREATE TYPE "SeveridadAlerta" AS ENUM ('CRITICA', 'ATENCION', 'INFO');

-- CreateEnum
CREATE TYPE "EstadoAlerta" AS ENUM ('ABIERTA', 'RESUELTA');

-- CreateTable
CREATE TABLE "Empresa" (
    "id" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "zona" TEXT NOT NULL,
    "zonaHoraria" TEXT NOT NULL DEFAULT 'America/Mexico_City',
    "creadaEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Empresa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConfiguracionEmpresa" (
    "empresaId" TEXT NOT NULL,
    "toleranciaEfectivo" DECIMAL(12,2) NOT NULL DEFAULT 100,
    "maxFotosEntrega" INTEGER NOT NULL DEFAULT 3,
    "radioGeocercaMetros" INTEGER NOT NULL DEFAULT 150,

    CONSTRAINT "ConfiguracionEmpresa_pkey" PRIMARY KEY ("empresaId")
);

-- CreateTable
CREATE TABLE "ModuloEmpresa" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "clave" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "descripcion" TEXT NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ModuloEmpresa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampoEntrega" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "clave" TEXT NOT NULL,
    "etiqueta" TEXT NOT NULL,
    "obligatorio" BOOLEAN NOT NULL DEFAULT false,
    "orden" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "CampoEntrega_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Folio" (
    "empresaId" TEXT NOT NULL,
    "serie" TEXT NOT NULL,
    "siguiente" INTEGER NOT NULL,

    CONSTRAINT "Folio_pkey" PRIMARY KEY ("empresaId","serie")
);

-- CreateTable
CREATE TABLE "Usuario" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "usuario" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "email" TEXT,
    "rol" "Rol" NOT NULL,
    "pinHash" TEXT NOT NULL,
    "clienteId" TEXT,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Usuario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Dispositivo" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "usuarioId" TEXT,
    "ultimaSincronizacion" TIMESTAMP(3),

    CONSTRAINT "Dispositivo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Unidad" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "placa" TEXT NOT NULL,
    "kilometraje" INTEGER NOT NULL DEFAULT 0,
    "activo" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Unidad_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Producto" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "precioCaja" DECIMAL(12,2) NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Producto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogoMotivo" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "tipo" "TipoMotivo" NOT NULL,
    "clave" TEXT NOT NULL,
    "descripcion" TEXT NOT NULL,
    "orden" INTEGER NOT NULL DEFAULT 0,
    "activo" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "CatalogoMotivo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Cliente" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "direccion" TEXT NOT NULL,
    "colonia" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "canal" TEXT NOT NULL,
    "diasVisita" TEXT[],
    "horaCierre" TEXT,
    "contactoNombre" TEXT NOT NULL,
    "contactoTelefono" TEXT NOT NULL,
    "limiteCredito" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "activo" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Cliente_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Ruta" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "fecha" DATE NOT NULL,
    "estado" "EstadoRuta" NOT NULL DEFAULT 'PLANEADA',
    "repartidorId" TEXT NOT NULL,
    "unidadId" TEXT,
    "kmInicial" INTEGER,
    "kmFinal" INTEGER,
    "iniciadaEn" TIMESTAMP(3),
    "cerradaEn" TIMESTAMP(3),

    CONSTRAINT "Ruta_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CargaLinea" (
    "id" TEXT NOT NULL,
    "rutaId" TEXT NOT NULL,
    "productoId" TEXT NOT NULL,
    "cargadas" INTEGER NOT NULL,
    "contadas" INTEGER,
    "motivoId" TEXT,

    CONSTRAINT "CargaLinea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Parada" (
    "id" TEXT NOT NULL,
    "rutaId" TEXT NOT NULL,
    "clienteId" TEXT NOT NULL,
    "pedidoId" TEXT,
    "secuencia" INTEGER NOT NULL,
    "estado" "EstadoParada" NOT NULL DEFAULT 'PENDIENTE',
    "etaPlaneada" TIMESTAMP(3),
    "llegadaEn" TIMESTAMP(3),

    CONSTRAINT "Parada_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosicionGps" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "rutaId" TEXT,
    "unidadId" TEXT,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "precisionMetros" DOUBLE PRECISION,
    "registradaEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PosicionGps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Pedido" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "clienteId" TEXT NOT NULL,
    "folio" TEXT NOT NULL,
    "origen" "OrigenPedido" NOT NULL DEFAULT 'PREVENTA',
    "fechaCompromiso" DATE NOT NULL,
    "nota" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Pedido_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PedidoLinea" (
    "id" TEXT NOT NULL,
    "pedidoId" TEXT NOT NULL,
    "productoId" TEXT NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "precioUnitario" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "PedidoLinea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Entrega" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "paradaId" TEXT NOT NULL,
    "folio" TEXT NOT NULL,
    "estado" "EstadoEntrega" NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "receptorNombre" TEXT NOT NULL,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "precisionMetros" DOUBLE PRECISION,
    "distanciaClienteMetros" DOUBLE PRECISION,
    "registradaEn" TIMESTAMP(3) NOT NULL,
    "dispositivoId" TEXT,

    CONSTRAINT "Entrega_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EntregaLinea" (
    "id" TEXT NOT NULL,
    "entregaId" TEXT NOT NULL,
    "productoId" TEXT NOT NULL,
    "cantidadPedida" INTEGER NOT NULL,
    "cantidadEntregada" INTEGER NOT NULL,
    "precioUnitario" DECIMAL(12,2) NOT NULL,
    "motivoFaltanteId" TEXT,

    CONSTRAINT "EntregaLinea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NoEntrega" (
    "id" TEXT NOT NULL,
    "paradaId" TEXT NOT NULL,
    "motivoId" TEXT NOT NULL,
    "comentario" TEXT,
    "reprogramarPara" DATE,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "precisionMetros" DOUBLE PRECISION,
    "registradaEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NoEntrega_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Archivo" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "tipo" "TipoArchivo" NOT NULL,
    "ruta" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "subidoPorId" TEXT NOT NULL,
    "entregaId" TEXT,
    "noEntregaId" TEXT,
    "incidenciaId" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Archivo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Documento" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "clienteId" TEXT NOT NULL,
    "entregaId" TEXT,
    "tipo" "TipoDocumento" NOT NULL,
    "folio" TEXT NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL,
    "vencimiento" DATE,
    "importe" DECIMAL(12,2) NOT NULL,
    "saldo" DECIMAL(12,2) NOT NULL,
    "estado" "EstadoDocumento" NOT NULL DEFAULT 'PENDIENTE',
    "timbradoEstado" "EstadoTimbrado" NOT NULL DEFAULT 'NO_APLICA',
    "uuidCfdi" TEXT,
    "timbradoError" TEXT,

    CONSTRAINT "Documento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Cobro" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "clienteId" TEXT NOT NULL,
    "paradaId" TEXT,
    "forma" "FormaPago" NOT NULL,
    "importeRecibido" DECIMAL(12,2) NOT NULL,
    "aplicado" DECIMAL(12,2) NOT NULL,
    "cambio" DECIMAL(12,2) NOT NULL,
    "registradoEn" TIMESTAMP(3) NOT NULL,
    "registradoPorId" TEXT NOT NULL,

    CONSTRAINT "Cobro_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PagoAplicacion" (
    "id" TEXT NOT NULL,
    "cobroId" TEXT NOT NULL,
    "documentoId" TEXT NOT NULL,
    "importe" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "PagoAplicacion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Corte" (
    "id" TEXT NOT NULL,
    "rutaId" TEXT NOT NULL,
    "paradasTotales" INTEGER NOT NULL,
    "paradasResueltas" INTEGER NOT NULL,
    "venta" DECIMAL(12,2) NOT NULL,
    "cajasCargadas" INTEGER NOT NULL,
    "cajasVendidas" INTEGER NOT NULL,
    "cajasDevueltas" INTEGER NOT NULL,
    "efectivoSistema" DECIMAL(12,2) NOT NULL,
    "efectivoDeclarado" DECIMAL(12,2) NOT NULL,
    "diferencia" DECIMAL(12,2) NOT NULL,
    "tolerancia" DECIMAL(12,2) NOT NULL,
    "justificacion" TEXT,
    "estado" "EstadoCorte" NOT NULL,
    "registradoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resueltoEn" TIMESTAMP(3),
    "resueltoPorId" TEXT,

    CONSTRAINT "Corte_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Incidencia" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "entregaId" TEXT NOT NULL,
    "clienteId" TEXT NOT NULL,
    "motivoId" TEXT NOT NULL,
    "productoId" TEXT,
    "cantidad" INTEGER NOT NULL DEFAULT 1,
    "comentario" TEXT,
    "estado" "EstadoIncidencia" NOT NULL DEFAULT 'ABIERTA',
    "respuesta" TEXT,
    "reportadaPorId" TEXT NOT NULL,
    "creadaEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Incidencia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Alerta" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "tipo" "TipoAlerta" NOT NULL,
    "severidad" "SeveridadAlerta" NOT NULL,
    "titulo" TEXT NOT NULL,
    "detalle" TEXT NOT NULL,
    "rutaId" TEXT,
    "corteId" TEXT,
    "dispositivoId" TEXT,
    "requiereAprobacion" BOOLEAN NOT NULL DEFAULT false,
    "estado" "EstadoAlerta" NOT NULL DEFAULT 'ABIERTA',
    "creadaEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resueltaEn" TIMESTAMP(3),
    "resueltaPorId" TEXT,

    CONSTRAINT "Alerta_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IdempotencyRecord" (
    "empresaId" TEXT NOT NULL,
    "clave" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "metodo" TEXT NOT NULL,
    "ruta" TEXT NOT NULL,
    "hashCuerpo" TEXT NOT NULL,
    "statusCode" INTEGER,
    "respuesta" JSONB,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IdempotencyRecord_pkey" PRIMARY KEY ("empresaId","clave")
);

-- CreateIndex
CREATE UNIQUE INDEX "Empresa_codigo_key" ON "Empresa"("codigo");

-- CreateIndex
CREATE UNIQUE INDEX "ModuloEmpresa_empresaId_clave_key" ON "ModuloEmpresa"("empresaId", "clave");

-- CreateIndex
CREATE UNIQUE INDEX "CampoEntrega_empresaId_clave_key" ON "CampoEntrega"("empresaId", "clave");

-- CreateIndex
CREATE INDEX "Usuario_clienteId_idx" ON "Usuario"("clienteId");

-- CreateIndex
CREATE UNIQUE INDEX "Usuario_empresaId_usuario_key" ON "Usuario"("empresaId", "usuario");

-- CreateIndex
CREATE UNIQUE INDEX "Dispositivo_empresaId_codigo_key" ON "Dispositivo"("empresaId", "codigo");

-- CreateIndex
CREATE UNIQUE INDEX "Unidad_empresaId_placa_key" ON "Unidad"("empresaId", "placa");

-- CreateIndex
CREATE UNIQUE INDEX "Producto_empresaId_sku_key" ON "Producto"("empresaId", "sku");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogoMotivo_empresaId_tipo_clave_key" ON "CatalogoMotivo"("empresaId", "tipo", "clave");

-- CreateIndex
CREATE UNIQUE INDEX "Cliente_empresaId_codigo_key" ON "Cliente"("empresaId", "codigo");

-- CreateIndex
CREATE INDEX "Ruta_empresaId_fecha_idx" ON "Ruta"("empresaId", "fecha");

-- CreateIndex
CREATE INDEX "Ruta_repartidorId_fecha_idx" ON "Ruta"("repartidorId", "fecha");

-- CreateIndex
CREATE UNIQUE INDEX "Ruta_empresaId_codigo_fecha_key" ON "Ruta"("empresaId", "codigo", "fecha");

-- CreateIndex
CREATE UNIQUE INDEX "CargaLinea_rutaId_productoId_key" ON "CargaLinea"("rutaId", "productoId");

-- CreateIndex
CREATE UNIQUE INDEX "Parada_pedidoId_key" ON "Parada"("pedidoId");

-- CreateIndex
CREATE INDEX "Parada_clienteId_idx" ON "Parada"("clienteId");

-- CreateIndex
CREATE UNIQUE INDEX "Parada_rutaId_secuencia_key" ON "Parada"("rutaId", "secuencia");

-- CreateIndex
CREATE INDEX "PosicionGps_rutaId_registradaEn_idx" ON "PosicionGps"("rutaId", "registradaEn");

-- CreateIndex
CREATE INDEX "PosicionGps_usuarioId_registradaEn_idx" ON "PosicionGps"("usuarioId", "registradaEn");

-- CreateIndex
CREATE INDEX "Pedido_clienteId_idx" ON "Pedido"("clienteId");

-- CreateIndex
CREATE UNIQUE INDEX "Pedido_empresaId_folio_key" ON "Pedido"("empresaId", "folio");

-- CreateIndex
CREATE UNIQUE INDEX "PedidoLinea_pedidoId_productoId_key" ON "PedidoLinea"("pedidoId", "productoId");

-- CreateIndex
CREATE UNIQUE INDEX "Entrega_paradaId_key" ON "Entrega"("paradaId");

-- CreateIndex
CREATE UNIQUE INDEX "Entrega_empresaId_folio_key" ON "Entrega"("empresaId", "folio");

-- CreateIndex
CREATE UNIQUE INDEX "EntregaLinea_entregaId_productoId_key" ON "EntregaLinea"("entregaId", "productoId");

-- CreateIndex
CREATE UNIQUE INDEX "NoEntrega_paradaId_key" ON "NoEntrega"("paradaId");

-- CreateIndex
CREATE UNIQUE INDEX "Archivo_ruta_key" ON "Archivo"("ruta");

-- CreateIndex
CREATE INDEX "Archivo_entregaId_idx" ON "Archivo"("entregaId");

-- CreateIndex
CREATE INDEX "Archivo_noEntregaId_idx" ON "Archivo"("noEntregaId");

-- CreateIndex
CREATE INDEX "Archivo_incidenciaId_idx" ON "Archivo"("incidenciaId");

-- CreateIndex
CREATE UNIQUE INDEX "Documento_entregaId_key" ON "Documento"("entregaId");

-- CreateIndex
CREATE INDEX "Documento_clienteId_estado_idx" ON "Documento"("clienteId", "estado");

-- CreateIndex
CREATE UNIQUE INDEX "Documento_empresaId_tipo_folio_key" ON "Documento"("empresaId", "tipo", "folio");

-- CreateIndex
CREATE INDEX "Cobro_clienteId_idx" ON "Cobro"("clienteId");

-- CreateIndex
CREATE INDEX "Cobro_paradaId_idx" ON "Cobro"("paradaId");

-- CreateIndex
CREATE UNIQUE INDEX "PagoAplicacion_cobroId_documentoId_key" ON "PagoAplicacion"("cobroId", "documentoId");

-- CreateIndex
CREATE UNIQUE INDEX "Corte_rutaId_key" ON "Corte"("rutaId");

-- CreateIndex
CREATE INDEX "Incidencia_empresaId_estado_idx" ON "Incidencia"("empresaId", "estado");

-- CreateIndex
CREATE INDEX "Alerta_empresaId_estado_creadaEn_idx" ON "Alerta"("empresaId", "estado", "creadaEn");

-- CreateIndex
CREATE INDEX "IdempotencyRecord_creadoEn_idx" ON "IdempotencyRecord"("creadoEn");

-- AddForeignKey
ALTER TABLE "ConfiguracionEmpresa" ADD CONSTRAINT "ConfiguracionEmpresa_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModuloEmpresa" ADD CONSTRAINT "ModuloEmpresa_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampoEntrega" ADD CONSTRAINT "CampoEntrega_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Folio" ADD CONSTRAINT "Folio_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Usuario" ADD CONSTRAINT "Usuario_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Usuario" ADD CONSTRAINT "Usuario_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dispositivo" ADD CONSTRAINT "Dispositivo_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dispositivo" ADD CONSTRAINT "Dispositivo_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Unidad" ADD CONSTRAINT "Unidad_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Producto" ADD CONSTRAINT "Producto_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogoMotivo" ADD CONSTRAINT "CatalogoMotivo_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cliente" ADD CONSTRAINT "Cliente_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ruta" ADD CONSTRAINT "Ruta_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ruta" ADD CONSTRAINT "Ruta_repartidorId_fkey" FOREIGN KEY ("repartidorId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ruta" ADD CONSTRAINT "Ruta_unidadId_fkey" FOREIGN KEY ("unidadId") REFERENCES "Unidad"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CargaLinea" ADD CONSTRAINT "CargaLinea_rutaId_fkey" FOREIGN KEY ("rutaId") REFERENCES "Ruta"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CargaLinea" ADD CONSTRAINT "CargaLinea_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "Producto"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CargaLinea" ADD CONSTRAINT "CargaLinea_motivoId_fkey" FOREIGN KEY ("motivoId") REFERENCES "CatalogoMotivo"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Parada" ADD CONSTRAINT "Parada_rutaId_fkey" FOREIGN KEY ("rutaId") REFERENCES "Ruta"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Parada" ADD CONSTRAINT "Parada_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Parada" ADD CONSTRAINT "Parada_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "Pedido"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosicionGps" ADD CONSTRAINT "PosicionGps_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosicionGps" ADD CONSTRAINT "PosicionGps_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosicionGps" ADD CONSTRAINT "PosicionGps_rutaId_fkey" FOREIGN KEY ("rutaId") REFERENCES "Ruta"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosicionGps" ADD CONSTRAINT "PosicionGps_unidadId_fkey" FOREIGN KEY ("unidadId") REFERENCES "Unidad"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pedido" ADD CONSTRAINT "Pedido_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pedido" ADD CONSTRAINT "Pedido_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PedidoLinea" ADD CONSTRAINT "PedidoLinea_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "Pedido"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PedidoLinea" ADD CONSTRAINT "PedidoLinea_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "Producto"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Entrega" ADD CONSTRAINT "Entrega_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Entrega" ADD CONSTRAINT "Entrega_paradaId_fkey" FOREIGN KEY ("paradaId") REFERENCES "Parada"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Entrega" ADD CONSTRAINT "Entrega_dispositivoId_fkey" FOREIGN KEY ("dispositivoId") REFERENCES "Dispositivo"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EntregaLinea" ADD CONSTRAINT "EntregaLinea_entregaId_fkey" FOREIGN KEY ("entregaId") REFERENCES "Entrega"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EntregaLinea" ADD CONSTRAINT "EntregaLinea_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "Producto"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EntregaLinea" ADD CONSTRAINT "EntregaLinea_motivoFaltanteId_fkey" FOREIGN KEY ("motivoFaltanteId") REFERENCES "CatalogoMotivo"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NoEntrega" ADD CONSTRAINT "NoEntrega_paradaId_fkey" FOREIGN KEY ("paradaId") REFERENCES "Parada"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NoEntrega" ADD CONSTRAINT "NoEntrega_motivoId_fkey" FOREIGN KEY ("motivoId") REFERENCES "CatalogoMotivo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Archivo" ADD CONSTRAINT "Archivo_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Archivo" ADD CONSTRAINT "Archivo_subidoPorId_fkey" FOREIGN KEY ("subidoPorId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Archivo" ADD CONSTRAINT "Archivo_entregaId_fkey" FOREIGN KEY ("entregaId") REFERENCES "Entrega"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Archivo" ADD CONSTRAINT "Archivo_noEntregaId_fkey" FOREIGN KEY ("noEntregaId") REFERENCES "NoEntrega"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Archivo" ADD CONSTRAINT "Archivo_incidenciaId_fkey" FOREIGN KEY ("incidenciaId") REFERENCES "Incidencia"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Documento" ADD CONSTRAINT "Documento_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Documento" ADD CONSTRAINT "Documento_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Documento" ADD CONSTRAINT "Documento_entregaId_fkey" FOREIGN KEY ("entregaId") REFERENCES "Entrega"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cobro" ADD CONSTRAINT "Cobro_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cobro" ADD CONSTRAINT "Cobro_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cobro" ADD CONSTRAINT "Cobro_paradaId_fkey" FOREIGN KEY ("paradaId") REFERENCES "Parada"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cobro" ADD CONSTRAINT "Cobro_registradoPorId_fkey" FOREIGN KEY ("registradoPorId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PagoAplicacion" ADD CONSTRAINT "PagoAplicacion_cobroId_fkey" FOREIGN KEY ("cobroId") REFERENCES "Cobro"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PagoAplicacion" ADD CONSTRAINT "PagoAplicacion_documentoId_fkey" FOREIGN KEY ("documentoId") REFERENCES "Documento"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Corte" ADD CONSTRAINT "Corte_rutaId_fkey" FOREIGN KEY ("rutaId") REFERENCES "Ruta"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Corte" ADD CONSTRAINT "Corte_resueltoPorId_fkey" FOREIGN KEY ("resueltoPorId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Incidencia" ADD CONSTRAINT "Incidencia_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Incidencia" ADD CONSTRAINT "Incidencia_entregaId_fkey" FOREIGN KEY ("entregaId") REFERENCES "Entrega"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Incidencia" ADD CONSTRAINT "Incidencia_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Incidencia" ADD CONSTRAINT "Incidencia_motivoId_fkey" FOREIGN KEY ("motivoId") REFERENCES "CatalogoMotivo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Incidencia" ADD CONSTRAINT "Incidencia_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "Producto"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Incidencia" ADD CONSTRAINT "Incidencia_reportadaPorId_fkey" FOREIGN KEY ("reportadaPorId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alerta" ADD CONSTRAINT "Alerta_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alerta" ADD CONSTRAINT "Alerta_rutaId_fkey" FOREIGN KEY ("rutaId") REFERENCES "Ruta"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alerta" ADD CONSTRAINT "Alerta_corteId_fkey" FOREIGN KEY ("corteId") REFERENCES "Corte"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alerta" ADD CONSTRAINT "Alerta_dispositivoId_fkey" FOREIGN KEY ("dispositivoId") REFERENCES "Dispositivo"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alerta" ADD CONSTRAINT "Alerta_resueltaPorId_fkey" FOREIGN KEY ("resueltaPorId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IdempotencyRecord" ADD CONSTRAINT "IdempotencyRecord_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;
