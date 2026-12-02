// backend/prisma/seed.ts
// Migra los datos de prueba de src/app/data.ts y data-extra.ts (ya eliminados del frontend)
// a PostgreSQL, de forma consistente:
//  - Las cifras (paradas, venta, inventario, efectivo) ya NO son constantes: salen de los datos.
//  - Las rutas se generan para el día en que se ejecuta el seed (zona America/Mexico_City).
//  - Catálogos de motivos unificados (faltante en entrega = diferencia de carga = DIFERENCIA_PRODUCTO).
//
// Ejecutar:  npx prisma migrate dev   (corre el seed automáticamente)  ·  o  npm run db:seed
// Usuarios demo (PIN 1234 para todos), empresa "distribuidora-norte":
//   lmartinez (repartidor R-114) · jperez (R-118) · arios (R-107)
//   dona.mari (negocio Abarrotes Doña Mari) · supervisor · admin
import { PrismaClient, Prisma, type EstadoParada } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();
const D = (pesos: number) => new Prisma.Decimal(pesos.toFixed(2));

const ZONA = 'America/Mexico_City';
const OFFSET = '-06:00'; // México centro (sin horario de verano desde 2022)
const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dia = (delta: number) => {
  const d = new Date(`${hoy}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
};
const fechaDb = (diaStr: string) => new Date(`${diaStr}T00:00:00.000Z`);
const hora = (diaStr: string, hhmm: string) => new Date(`${diaStr}T${hhmm}:00${OFFSET}`);
const haceMin = (min: number) => new Date(Date.now() - min * 60_000);

async function main() {
  console.log(`🌱 Seed EnRuta para el día ${hoy} (${ZONA})`);

  // Limpieza completa (todas las tablas cuelgan de Empresa).
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "Empresa" CASCADE');

  // ───────── Empresa y configuración ─────────
  const empresa = await prisma.empresa.create({
    data: {
      codigo: 'distribuidora-norte', nombre: 'Distribuidora Norte', zona: 'Centro Veracruz', zonaHoraria: ZONA,
      // Datos fiscales FICTICIOS (proyecto escolar; la Carta Porte es una simulación).
      rfc: 'DNO200101AB1', razonSocial: 'DISTRIBUIDORA NORTE SA DE CV', regimenFiscal: '601', codigoPostal: '91700',
    },
  });
  const E = empresa.id;
  await prisma.configuracionEmpresa.create({
    data: {
      empresaId: E, toleranciaEfectivo: D(100), maxFotosEntrega: 3, radioGeocercaMetros: 150,
      bodegaLat: 19.1795, bodegaLng: -96.1298, bodegaDireccion: 'Av. Díaz Mirón 2500, Col. Moderno, Veracruz, Ver.', bodegaCodigoPostal: '91918',
      horaSalida: '08:00', minutosServicio: 10,
    },
  });
  await prisma.moduloEmpresa.createMany({
    data: [
      { empresaId: E, clave: 'PREVENTA', nombre: 'Preventa', descripcion: 'Pedido anticipado en el punto de venta', activo: true },
      { empresaId: E, clave: 'AUTOVENTA', nombre: 'Autoventa', descripcion: 'Venta y entrega en el mismo momento', activo: true },
      { empresaId: E, clave: 'COMODATO', nombre: 'Activos en comodato', descripcion: 'Refrigeradores y exhibidores', activo: false },
    ],
  });
  await prisma.campoEntrega.createMany({
    data: [
      { empresaId: E, clave: 'FIRMA', etiqueta: 'Firma del receptor', obligatorio: true, orden: 1 },
      { empresaId: E, clave: 'FOTO', etiqueta: 'Fotografía de la mercancía', obligatorio: true, orden: 2 },
      { empresaId: E, clave: 'TEMPERATURA', etiqueta: 'Temperatura del refrigerador', obligatorio: false, orden: 3 },
    ],
  });

  // ───────── Catálogo de motivos (unificado) ─────────
  const motivosDef: [Prisma.CatalogoMotivoCreateManyInput['tipo'], string, string][] = [
    ['DIFERENCIA_PRODUCTO', 'DANADO', 'Producto dañado'],
    ['DIFERENCIA_PRODUCTO', 'ERROR_CONTEO', 'Error de conteo en almacén'],
    ['DIFERENCIA_PRODUCTO', 'MERMA', 'Merma en ruta'],
    ['DIFERENCIA_PRODUCTO', 'RECHAZO_PARCIAL', 'Rechazo parcial del cliente'],
    ['DIFERENCIA_PRODUCTO', 'SIN_EXISTENCIA', 'Sin existencia en la unidad'],
    ['NO_ENTREGA', 'LOCAL_CERRADO', 'Local cerrado'],
    ['NO_ENTREGA', 'RECHAZO', 'Cliente rechazó la mercancía'],
    ['NO_ENTREGA', 'SIN_DINERO', 'Sin dinero para pagar'],
    ['NO_ENTREGA', 'DIRECCION', 'Dirección incorrecta'],
    ['NO_ENTREGA', 'CREDITO_EXCEDIDO', 'Crédito excedido'],
    ['INCIDENCIA', 'FALTO_PRODUCTO', 'Faltó producto'],
    ['INCIDENCIA', 'DANADO_CADUCO', 'Llegó dañado o caduco'],
    ['INCIDENCIA', 'COBRO_DE_MAS', 'Me cobraron de más'],
  ];
  await prisma.catalogoMotivo.createMany({
    data: motivosDef.map(([tipo, clave, descripcion], i) => ({ empresaId: E, tipo, clave, descripcion, orden: i })),
  });
  const motivo = async (clave: string) => (await prisma.catalogoMotivo.findFirstOrThrow({ where: { empresaId: E, clave } })).id;

  // ───────── Productos ─────────
  const productosDef: [string, string, number][] = [
    ['P01', 'Pan de caja grande', 380],
    ['P02', 'Bollería surtida', 233.5],
    ['P03', 'Tortilla de harina', 205],
    ['P04', 'Pastelito individual', 290],
    ['P05', 'Pan integral', 240],
    ['P08', 'Concha', 256],
  ];
  const productos: Record<string, { id: string; precio: number }> = {};
  for (const [sku, nombre, precio] of productosDef) {
    // 50181900 = Pan, galletas y pastelitos (c_ClaveProdServ) · XBX = Caja (c_ClaveUnidad). Peso aproximado por caja.
    const p = await prisma.producto.create({
      data: { empresaId: E, sku, nombre, precioCaja: D(precio), claveProdServSat: '50181900', claveUnidadSat: 'XBX', pesoKgCaja: sku === 'P03' ? 6 : 4.5 },
    });
    productos[sku] = { id: p.id, precio };
  }

  // ───────── Unidades ─────────
  // Datos SICT ficticios. TPAF01 = autotransporte federal de carga general · C2 = camión unitario 2 ejes · VL = vehículo ligero.
  const sict = (permiso: string, config: string, pbv: number, anio: number, poliza: string) => ({
    permisoSict: permiso, numPermisoSict: `SICT-${poliza.slice(-4)}`, configVehicular: config, pesoBrutoVehicularTon: pbv, anioModelo: anio,
    aseguradoraRespCivil: 'Seguros Ejemplo SA', polizaRespCivil: poliza, polizaVigencia: fechaDb(dia(240)),
  });
  const u1 = await prisma.unidad.create({ data: { empresaId: E, nombre: 'Camioneta 3.5T', placa: 'ABC-123', kilometraje: 84320, ...sict('TPAF01', 'C2', 6.5, 2021, 'POL-0001234') } });
  const u2 = await prisma.unidad.create({ data: { empresaId: E, nombre: 'Camioneta 1.5T', placa: 'XYZ-201', kilometraje: 61905, ...sict('TPXX00', 'VL', 2.8, 2022, 'POL-0005678') } });
  const u3 = await prisma.unidad.create({ data: { empresaId: E, nombre: 'Furgón refrigerado', placa: 'REF-908', kilometraje: 112480, ...sict('TPAF01', 'C2', 7.2, 2019, 'POL-0009012') } });

  // ───────── Clientes (Centro de Veracruz) ─────────
  type ClienteDef = { codigo: string; nombre: string; direccion: string; colonia?: string; lat: number; lng: number; cierre?: string; limite?: number; contacto?: [string, string] };
  const clientesDef: ClienteDef[] = [
    // R-114
    { codigo: 'C001', nombre: 'Abarrotes San José', direccion: 'Independencia 1020', lat: 19.2032, lng: -96.1371 },
    { codigo: 'C002', nombre: 'Tienda Lupita', direccion: 'Madero 455', lat: 19.2011, lng: -96.1402 },
    { codigo: 'C003', nombre: 'Cremería La Vaquita', direccion: 'Zaragoza 318', lat: 19.1994, lng: -96.1389 },
    { codigo: 'C004', nombre: 'Miscelánea Toño', direccion: 'Arista 702', lat: 19.1979, lng: -96.1356 },
    { codigo: 'C005', nombre: 'Abarrotes El Puerto', direccion: 'Landero y Coss 140', lat: 19.1968, lng: -96.1331 },
    { codigo: 'C006', nombre: 'Minisúper El Roble', direccion: 'Mario Molina 88', lat: 19.1952, lng: -96.1349 },
    { codigo: 'C007', nombre: 'Papelería Sol', direccion: 'Lerdo 233', lat: 19.1941, lng: -96.1372 },
    { codigo: 'C008', nombre: 'Abarrotes Doña Mari', direccion: 'Av. Juárez 210', lat: 19.1929, lng: -96.1394, cierre: '20:00', limite: 5000, contacto: ['María Rodríguez', '55 1234 5678'] },
    { codigo: 'C009', nombre: 'Tienda La Esquina', direccion: 'Hidalgo 14', lat: 19.1907, lng: -96.1418, cierre: '14:00' },
    { codigo: 'C010', nombre: 'Abarrotes Malecón', direccion: 'Insurgentes Veracruzanos 50', lat: 19.1889, lng: -96.1376 },
    // R-118
    { codigo: 'C011', nombre: 'Súper Los Pinos', direccion: 'Díaz Mirón 1500', colonia: 'Col. Ignacio Zaragoza', lat: 19.1845, lng: -96.1452 },
    { codigo: 'C012', nombre: 'Tienda El Faro', direccion: 'Cuauhtémoc 870', colonia: 'Col. Ignacio Zaragoza', lat: 19.1822, lng: -96.1478 },
    { codigo: 'C013', nombre: 'Abarrotes La Palma', direccion: 'Allende 1210', colonia: 'Col. Formando Hogar', lat: 19.1798, lng: -96.1501 },
    { codigo: 'C014', nombre: 'Miscelánea Rosita', direccion: 'Orizaba 640', colonia: 'Col. Formando Hogar', lat: 19.1771, lng: -96.1489 },
    { codigo: 'C015', nombre: 'Cremería Don Beto', direccion: 'Pino Suárez 905', colonia: 'Col. Formando Hogar', lat: 19.1753, lng: -96.1463 },
    { codigo: 'C016', nombre: 'Tienda Mi Ranchito', direccion: 'Rayón 330', colonia: 'Col. Flores Magón', lat: 19.1736, lng: -96.1440 },
    // R-107
    { codigo: 'C017', nombre: 'Abarrotes El Ancla', direccion: 'Bravo 77', colonia: 'Col. Ricardo Flores Magón', lat: 19.2075, lng: -96.1305 },
    { codigo: 'C018', nombre: 'Tienda La Paz', direccion: 'Ortiz 412', colonia: 'Col. Ricardo Flores Magón', lat: 19.2098, lng: -96.1281 },
    { codigo: 'C019', nombre: 'Miscelánea Gaviota', direccion: 'Esteban Morales 260', colonia: 'Col. Ricardo Flores Magón', lat: 19.2117, lng: -96.1259 },
    { codigo: 'C020', nombre: 'Súper Coral', direccion: 'Victimas del 25 de junio 30', colonia: 'Col. Ricardo Flores Magón', lat: 19.2139, lng: -96.1240 },
    { codigo: 'C021', nombre: 'Abarrotes Puerto Nuevo', direccion: 'Allende 15', colonia: 'Col. Ricardo Flores Magón', lat: 19.2160, lng: -96.1222 },
  ];
  const clientes: Record<string, { id: string; lat: number; lng: number; nombre: string }> = {};
  for (const c of clientesDef) {
    const creado = await prisma.cliente.create({
      data: {
        empresaId: E,
        codigo: c.codigo,
        nombre: c.nombre,
        direccion: c.direccion,
        colonia: c.colonia ?? 'Col. Centro',
        lat: c.lat,
        lng: c.lng,
        canal: 'Tienda tradicional',
        diasVisita: ['L', 'M', 'V'],
        horaCierre: c.cierre ?? '21:00',
        contactoNombre: c.contacto?.[0] ?? 'Encargado',
        contactoTelefono: c.contacto?.[1] ?? '229 000 0000',
        limiteCredito: D(c.limite ?? 3000),
        codigoPostal: '91700',
        ...(c.codigo === 'C008' ? { rfc: 'RORM700505XY9', email: 'dona.mari@correo.mx' } : {}),
      },
    });
    clientes[c.codigo] = { id: creado.id, lat: c.lat, lng: c.lng, nombre: c.nombre };
  }

  // ───────── Usuarios (PIN 1234) y dispositivos ─────────
  const pinHash = await bcrypt.hash('1234', 10);
  const usuario = (u: string, nombre: string, rol: 'REPARTIDOR' | 'NEGOCIO' | 'SUPERVISOR' | 'ADMIN', clienteId?: string, extra: Record<string, unknown> = {}) =>
    prisma.usuario.create({ data: { empresaId: E, usuario: u, nombre, rol, pinHash, clienteId: clienteId ?? null, ...extra } });
  // Perfil de operadores FICTICIO (licencia federal tipo B/E para Carta Porte y SICT).
  const operador = (rfc: string, lic: string, tipo: string, venceEnDias: number, tel: string) => ({
    rfc, licenciaNumero: lic, licenciaTipo: tipo, licenciaVigencia: fechaDb(dia(venceEnDias)), telefono: tel,
  });
  const luis = await usuario('lmartinez', 'Luis Martínez', 'REPARTIDOR', undefined, operador('MALL850101AB1', 'VER-1029384', 'B', 400, '229 111 2233'));
  const jorge = await usuario('jperez', 'Jorge Pérez', 'REPARTIDOR', undefined, operador('PEPJ880202CD2', 'VER-5566778', 'B', 20, '229 444 5566'));
  const ana = await usuario('arios', 'Ana Ríos', 'REPARTIDOR', undefined, operador('RIAA900303EF3', 'VER-9988776', 'E', 600, '229 777 8899'));
  const mari = await usuario('dona.mari', 'María Rodríguez', 'NEGOCIO', clientes['C008']!.id, { telefono: '55 1234 5678', email: 'dona.mari@correo.mx' });
  await usuario('supervisor', 'Carla Gómez', 'SUPERVISOR');
  await usuario('admin', 'Administrador Distribuidora Norte', 'ADMIN');
  void mari;

  const tec0442 = await prisma.dispositivo.create({ data: { empresaId: E, codigo: 'TEC-0442', usuarioId: luis.id, ultimaSincronizacion: haceMin(15) } });
  const tec0397 = await prisma.dispositivo.create({ data: { empresaId: E, codigo: 'TEC-0397', usuarioId: jorge.id, ultimaSincronizacion: haceMin(200) } });
  const tec0415 = await prisma.dispositivo.create({ data: { empresaId: E, codigo: 'TEC-0415', usuarioId: ana.id, ultimaSincronizacion: haceMin(10) } });

  // ───────── Helpers de operación ─────────
  let folio = 8820;
  const sigFolio = () => `F-${folio++}`;
  let pedidoN = 5000;

  type Linea = [sku: string, pedidas: number, entregadas?: number, motivoClave?: string];

  async function crearParada(opts: {
    rutaId: string;
    secuencia: number;
    cliente: string;
    diaStr: string;
    eta: string;
    lineas: Linea[];
    nota?: string;
  }) {
    const c = clientes[opts.cliente]!;
    const pedido = await prisma.pedido.create({
      data: {
        empresaId: E,
        clienteId: c.id,
        folio: `PV-${pedidoN++}`,
        origen: 'PREVENTA',
        fechaCompromiso: fechaDb(opts.diaStr),
        nota: opts.nota ?? null,
        creadoEn: hora(dia(-2), '17:30'),
        lineas: {
          create: opts.lineas.map(([sku, cantidad]) => ({
            productoId: productos[sku]!.id,
            cantidad,
            precioUnitario: D(productos[sku]!.precio),
          })),
        },
      },
    });
    return prisma.parada.create({
      data: { rutaId: opts.rutaId, clienteId: c.id, pedidoId: pedido.id, secuencia: opts.secuencia, etaPlaneada: hora(opts.diaStr, opts.eta) },
    });
  }

  /** Registra una entrega (con documento CxC y, opcionalmente, cobro en efectivo). */
  async function entregar(opts: {
    paradaId: string;
    cliente: string;
    lineas: Linea[];
    cuando: Date;
    dispositivoId: string;
    cobrar: 'TOTAL' | 'NADA';
    registradoPorId: string;
    distanciaM?: number;
    vencimientoDias?: number;
    receptor?: string;
    timbrado?: { estado: 'RECHAZADO'; error: string };
  }) {
    const c = clientes[opts.cliente]!;
    const lineas = await Promise.all(
      opts.lineas.map(async ([sku, pedidas, entregadas = pedidas, motivoClave]) => ({
        productoId: productos[sku]!.id,
        cantidadPedida: pedidas,
        cantidadEntregada: entregadas,
        precioUnitario: D(productos[sku]!.precio),
        motivoFaltanteId: entregadas < pedidas ? await motivo(motivoClave ?? 'DANADO') : null,
      })),
    );
    const total = opts.lineas.reduce((s, [sku, p, e = p]) => s + e * productos[sku]!.precio, 0);
    const parcial = lineas.some((l) => l.cantidadEntregada < l.cantidadPedida);
    const f = sigFolio();
    // Desplazamiento pequeño respecto al cliente (o el indicado para simular visita fuera de sitio).
    const off = (opts.distanciaM ?? 12) / 111_320;
    const entrega = await prisma.entrega.create({
      data: {
        empresaId: E,
        paradaId: opts.paradaId,
        folio: f,
        estado: parcial ? 'PARCIAL' : 'COMPLETA',
        total: D(total),
        receptorNombre: opts.receptor ?? 'Encargado de tienda',
        lat: c.lat + off,
        lng: c.lng,
        precisionMetros: 8,
        distanciaClienteMetros: opts.distanciaM ?? 12,
        registradaEn: opts.cuando,
        dispositivoId: opts.dispositivoId,
        lineas: { create: lineas },
      },
    });
    const venc = new Date(opts.cuando);
    venc.setUTCDate(venc.getUTCDate() + (opts.vencimientoDias ?? 7));
    const pagado = opts.cobrar === 'TOTAL';
    const doc = await prisma.documento.create({
      data: {
        empresaId: E,
        clienteId: c.id,
        entregaId: entrega.id,
        tipo: opts.timbrado ? 'FACTURA' : 'REMISION',
        folio: f,
        fecha: opts.cuando,
        vencimiento: fechaDb(venc.toISOString().slice(0, 10)),
        importe: D(total),
        saldo: D(pagado ? 0 : total),
        estado: pagado ? 'PAGADO' : 'PENDIENTE',
        timbradoEstado: opts.timbrado ? opts.timbrado.estado : 'NO_APLICA',
        timbradoError: opts.timbrado?.error ?? null,
      },
    });
    if (pagado) {
      await prisma.cobro.create({
        data: {
          empresaId: E,
          clienteId: c.id,
          paradaId: opts.paradaId,
          forma: 'EFECTIVO',
          importeRecibido: D(total),
          aplicado: D(total),
          cambio: D(0),
          registradoEn: new Date(opts.cuando.getTime() + 2 * 60_000),
          registradoPorId: opts.registradoPorId,
          aplicaciones: { create: [{ documentoId: doc.id, importe: D(total) }] },
        },
      });
    }
    await prisma.parada.update({ where: { id: opts.paradaId }, data: { estado: 'ENTREGADA', llegadaEn: opts.cuando } });
    return { entrega, total };
  }

  async function crearRuta(opts: { codigo: string; diaStr: string; repartidorId: string; unidadId: string | null; estado: 'PLANEADA' | 'EN_CURSO' | 'CERRADA'; carga: [string, number, number | null][] }) {
    return prisma.ruta.create({
      data: {
        empresaId: E,
        codigo: opts.codigo,
        fecha: fechaDb(opts.diaStr),
        estado: opts.estado,
        repartidorId: opts.repartidorId,
        unidadId: opts.unidadId,
        kmInicial: opts.estado === 'PLANEADA' ? null : 84000,
        iniciadaEn: opts.estado === 'PLANEADA' ? null : hora(opts.diaStr, '07:40'),
        cerradaEn: opts.estado === 'CERRADA' ? hora(opts.diaStr, '17:10') : null,
        carga: {
          create: opts.carga.map(([sku, cargadas, contadas]) => ({ productoId: productos[sku]!.id, cargadas, contadas })),
        },
      },
    });
  }

  async function cerrarConCorte(rutaId: string) {
    const ruta = await prisma.ruta.findUniqueOrThrow({
      where: { id: rutaId },
      include: { carga: true, paradas: { include: { entrega: { include: { lineas: true } } } } },
    });
    const entregas = ruta.paradas.flatMap((p) => (p.entrega ? [p.entrega] : []));
    const venta = entregas.reduce((s, e) => s.add(e.total), new Prisma.Decimal(0));
    const efectivo = await prisma.cobro.aggregate({ where: { parada: { rutaId }, forma: 'EFECTIVO' }, _sum: { aplicado: true } });
    const cargadas = ruta.carga.reduce((s, c) => s + (c.contadas ?? c.cargadas), 0);
    const vendidas = entregas.reduce((s, e) => s + e.lineas.reduce((s2, l) => s2 + l.cantidadEntregada, 0), 0);
    const sistema = efectivo._sum.aplicado ?? new Prisma.Decimal(0);
    await prisma.corte.create({
      data: {
        rutaId,
        paradasTotales: ruta.paradas.length,
        paradasResueltas: ruta.paradas.filter((p) => p.estado !== 'PENDIENTE').length,
        venta,
        cajasCargadas: cargadas,
        cajasVendidas: vendidas,
        cajasDevueltas: cargadas - vendidas,
        efectivoSistema: sistema,
        efectivoDeclarado: sistema,
        diferencia: D(0),
        tolerancia: D(100),
        estado: 'CUADRADO',
        registradoEn: ruta.cerradaEn ?? new Date(),
      },
    });
  }

  // ───────── Historial de Doña Mari (rutas R-114 cerradas) ─────────
  // Hace 5 días: entrega PARCIAL a crédito (faltó 1 caja) → queda saldo vencido de $1,240.00.
  const dMenos5 = dia(-5);
  const r5 = await crearRuta({ codigo: 'R-114', diaStr: dMenos5, repartidorId: luis.id, unidadId: u1.id, estado: 'CERRADA', carga: [['P01', 10, 10], ['P05', 8, 8], ['P04', 6, 6]] });
  const p5a = await crearParada({ rutaId: r5.id, secuencia: 1, cliente: 'C006', diaStr: dMenos5, eta: '09:40', lineas: [['P04', 4]] });
  await entregar({ paradaId: p5a.id, cliente: 'C006', lineas: [['P04', 4]], cuando: hora(dMenos5, '09:48'), dispositivoId: tec0442.id, cobrar: 'TOTAL', registradoPorId: luis.id });
  const p5b = await crearParada({ rutaId: r5.id, secuencia: 2, cliente: 'C008', diaStr: dMenos5, eta: '10:15', lineas: [['P01', 2], ['P05', 3]] });
  await entregar({
    paradaId: p5b.id, cliente: 'C008', lineas: [['P01', 2], ['P05', 3, 2, 'DANADO']], cuando: hora(dMenos5, '10:20'),
    dispositivoId: tec0442.id, cobrar: 'NADA', registradoPorId: luis.id, vencimientoDias: 3, receptor: 'María Rodríguez',
  });
  await cerrarConCorte(r5.id);

  // Hace 2 días: entrega COMPLETA pagada en efectivo.
  const dMenos2 = dia(-2);
  const r2 = await crearRuta({ codigo: 'R-114', diaStr: dMenos2, repartidorId: luis.id, unidadId: u1.id, estado: 'CERRADA', carga: [['P01', 8, 8], ['P03', 6, 6], ['P04', 8, 8], ['P08', 4, 4]] });
  const p2a = await crearParada({ rutaId: r2.id, secuencia: 1, cliente: 'C008', diaStr: dMenos2, eta: '10:15', lineas: [['P01', 3], ['P04', 3], ['P03', 2], ['P08', 2]] });
  await entregar({ paradaId: p2a.id, cliente: 'C008', lineas: [['P01', 3], ['P04', 3], ['P03', 2], ['P08', 2]], cuando: hora(dMenos2, '10:12'), dispositivoId: tec0442.id, cobrar: 'TOTAL', registradoPorId: luis.id, receptor: 'María Rodríguez' });
  const p2b = await crearParada({ rutaId: r2.id, secuencia: 2, cliente: 'C009', diaStr: dMenos2, eta: '11:00', lineas: [['P01', 2], ['P04', 2]] });
  await entregar({ paradaId: p2b.id, cliente: 'C009', lineas: [['P01', 2], ['P04', 2]], cuando: hora(dMenos2, '11:05'), dispositivoId: tec0442.id, cobrar: 'TOTAL', registradoPorId: luis.id });
  await cerrarConCorte(r2.id);

  // ───────── HOY · R-114 (Luis) — PLANEADA, carga parcialmente contada ─────────
  // Pedidos de las 10 paradas; la de Doña Mari es exactamente el pedido del prototipo (12 cajas · 6 SKU · $3,180.00).
  const pedidosR114: [string, Linea[], string?][] = [
    ['C001', [['P01', 4], ['P03', 3], ['P04', 6]]],
    ['C002', [['P02', 2], ['P04', 5], ['P08', 2]]],
    ['C003', [['P01', 3], ['P03', 4]]],
    ['C004', [['P01', 4], ['P02', 3], ['P04', 8], ['P05', 2]]],
    ['C005', [['P03', 3], ['P04', 6], ['P08', 3]]],
    ['C006', [['P01', 5], ['P02', 4], ['P04', 6]]],
    ['C007', [['P04', 4], ['P05', 2]]],
    ['C008', [['P01', 2], ['P02', 4], ['P04', 2], ['P03', 2], ['P05', 1], ['P08', 1]], 'Levantado por preventa'],
    ['C009', [['P01', 4], ['P02', 3], ['P03', 6], ['P04', 8], ['P05', 2]]],
    ['C010', [['P01', 6], ['P02', 5], ['P03', 5], ['P04', 10], ['P05', 3], ['P08', 4]]],
  ];
  // Carga = lo pedido + excedente (P01..P04 conservan las cifras del prototipo: 40/25/30/60).
  const r114 = await crearRuta({
    codigo: 'R-114', diaStr: hoy, repartidorId: luis.id, unidadId: u1.id, estado: 'PLANEADA',
    carga: [['P01', 40, 40], ['P02', 25, 25], ['P03', 30, 28], ['P04', 60, null], ['P05', 12, null], ['P08', 12, null]],
  });
  for (const [i, [cli, lineas, nota]] of pedidosR114.entries()) {
    const min = 8 * 60 + 30 + i * 25;
    await crearParada({ rutaId: r114.id, secuencia: i + 1, cliente: cli, diaStr: hoy, eta: `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`, lineas, nota });
  }

  // ───────── HOY · R-118 (Jorge) — EN CURSO, retrasada ─────────
  const r118 = await crearRuta({ codigo: 'R-118', diaStr: hoy, repartidorId: jorge.id, unidadId: u2.id, estado: 'EN_CURSO', carga: [['P01', 20, 20], ['P02', 12, 12], ['P04', 24, 24], ['P08', 10, 10]] });
  const r118Def: [string, Linea[]][] = [
    ['C011', [['P01', 4], ['P04', 5]]],
    ['C012', [['P02', 3], ['P04', 4], ['P08', 2]]],
    ['C013', [['P01', 3], ['P04', 3]]],
    ['C014', [['P01', 2], ['P02', 2], ['P08', 2]]],
    ['C015', [['P04', 4], ['P08', 2]]],
    ['C016', [['P01', 3], ['P02', 2], ['P04', 3]]],
  ];
  const paradas118 = [];
  for (const [i, [cli, lineas]] of r118Def.entries()) {
    paradas118.push(await crearParada({ rutaId: r118.id, secuencia: i + 1, cliente: cli, diaStr: hoy, eta: `0${8 + i}:00`.slice(-5), lineas }));
  }
  for (const [i, p] of paradas118.slice(0, 3).entries()) {
    const [cli, lineas] = r118Def[i]!;
    await entregar({
      paradaId: p.id, cliente: cli, lineas, cuando: haceMin(150 - i * 40), dispositivoId: tec0397.id, cobrar: i === 1 ? 'NADA' : 'TOTAL',
      registradoPorId: jorge.id, timbrado: i < 2 ? { estado: 'RECHAZADO', error: 'Código postal inválido' } : undefined,
    });
  }

  // ───────── HOY · R-107 (Ana) — EN CURSO, con visita fuera de sitio ─────────
  const r107 = await crearRuta({ codigo: 'R-107', diaStr: hoy, repartidorId: ana.id, unidadId: u3.id, estado: 'EN_CURSO', carga: [['P01', 15, 15], ['P03', 12, 12], ['P04', 18, 18], ['P05', 6, 6]] });
  const r107Def: [string, Linea[]][] = [
    ['C017', [['P01', 3], ['P03', 3]]],
    ['C018', [['P01', 2], ['P04', 4], ['P05', 2]]],
    ['C019', [['P03', 4], ['P04', 4]]],
    ['C020', [['P01', 4], ['P04', 6]]],
    ['C021', [['P01', 3], ['P03', 2], ['P05', 2]]],
  ];
  const paradas107 = [];
  for (const [i, [cli, lineas]] of r107Def.entries()) {
    paradas107.push(await crearParada({ rutaId: r107.id, secuencia: i + 1, cliente: cli, diaStr: hoy, eta: `0${8 + i}:30`.slice(-5), lineas }));
  }
  await entregar({ paradaId: paradas107[0]!.id, cliente: 'C017', lineas: r107Def[0]![1], cuando: haceMin(90), dispositivoId: tec0415.id, cobrar: 'TOTAL', registradoPorId: ana.id });
  await entregar({ paradaId: paradas107[1]!.id, cliente: 'C018', lineas: r107Def[1]![1], cuando: haceMin(40), dispositivoId: tec0415.id, cobrar: 'TOTAL', registradoPorId: ana.id, distanciaM: 640 });

  // ───────── Posiciones GPS (última conocida) ─────────
  const pos = (usuarioId: string, rutaId: string, unidadId: string, cli: string, min: number, dLat: number) =>
    prisma.posicionGps.create({
      data: { empresaId: E, usuarioId, rutaId, unidadId, lat: clientes[cli]!.lat + dLat, lng: clientes[cli]!.lng, precisionMetros: 10, registradaEn: haceMin(min) },
    });
  await pos(jorge.id, r118.id, u2.id, 'C013', 55, -0.0012);
  await pos(ana.id, r107.id, u3.id, 'C019', 6, -0.0009);

  // ───────── Alertas abiertas de la torre ─────────
  await prisma.alerta.createMany({
    data: [
      { empresaId: E, tipo: 'RUTA_RETRASADA', severidad: 'CRITICA', titulo: 'R-118 retrasada 48 min', detalle: 'Quedan 3 paradas · reasignar', rutaId: r118.id, creadaEn: haceMin(20) },
      { empresaId: E, tipo: 'VISITA_FUERA_DE_SITIO', severidad: 'CRITICA', titulo: 'Visita fuera de sitio', detalle: 'R-107 · Tienda La Paz · 640 m', rutaId: r107.id, creadaEn: haceMin(40) },
      { empresaId: E, tipo: 'TIMBRADO_RECHAZADO', severidad: 'ATENCION', titulo: 'Timbrado rechazado', detalle: 'Código postal inválido · 2 documentos', rutaId: r118.id, creadaEn: haceMin(100) },
      { empresaId: E, tipo: 'DISPOSITIVO_SIN_SINCRONIZAR', severidad: 'INFO', titulo: 'Dispositivo sin sincronizar', detalle: 'TEC-0397 · hace 3 h 20 min', dispositivoId: tec0397.id, creadaEn: haceMin(5) },
    ],
  });

  // Pedido hecho desde la app del negocio, pendiente de asignar a una ruta.
  await prisma.pedido.create({
    data: {
      empresaId: E, clienteId: clientes['C008']!.id, folio: `PV-${pedidoN++}`, origen: 'APP_NEGOCIO', estado: 'SOLICITADO',
      fechaCompromiso: fechaDb(dia(2)), nota: 'Para el fin de semana', creadoEn: haceMin(30),
      lineas: { create: [{ productoId: productos['P01']!.id, cantidad: 3, precioUnitario: D(380) }, { productoId: productos['P08']!.id, cantidad: 2, precioUnitario: D(256) }] },
    },
  });

  // Consecutivo de folios: el siguiente será F-8842 o posterior.
  await prisma.folio.create({ data: { empresaId: E, serie: 'F', siguiente: Math.max(folio, 8842) } });
  await prisma.folio.create({ data: { empresaId: E, serie: 'PV', siguiente: pedidoN } });

  const estados = await prisma.parada.groupBy({ by: ['estado'], _count: true, where: { ruta: { fecha: fechaDb(hoy) } } });
  console.log('   Paradas de hoy:', Object.fromEntries(estados.map((e: { estado: EstadoParada; _count: number }) => [e.estado, e._count])));
  console.log('✅ Seed completo. Empresa: distribuidora-norte · PIN de todos los usuarios: 1234');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
