// POST /cobros — registra un cobro y lo aplica a documentos (CxC).
// Orden de aplicación: documento de la entrega de esa parada → documentos más antiguos.
import { Router } from 'express';
import { z } from 'zod';
import { aCentavos, deCentavos } from '../lib/dinero';
import { conflicto, invalido } from '../lib/errores';
import { hoyEn } from '../lib/fechas';
import { mapCobro } from '../lib/mapeos';
import { prisma } from '../lib/prisma';
import { requerirRol, sesion } from '../middleware/auth';
import { idempotencia } from '../middleware/idempotencia';
import { cuentaCliente, documentosPendientes } from '../services/cuentas';
import { paradaAccesible } from './paradas.routes';

export const cobrosRouter = Router();

const cobroSchema = z.object({
  paradaId: z.string().min(1),
  forma: z.enum(['EFECTIVO', 'TRANSFERENCIA', 'CREDITO']),
  importeRecibidoCentavos: z.number().int().min(0).max(100_000_000),
  registradoEn: z.string().datetime({ offset: true }),
});

cobrosRouter.post('/cobros', requerirRol('REPARTIDOR'), idempotencia, async (req, res) => {
  const s = sesion(req);
  const body = cobroSchema.parse(req.body);
  const parada = await paradaAccesible(req, body.paradaId);
  if (parada.ruta.estado !== 'EN_CURSO') throw conflicto('RUTA_NO_EN_CURSO', 'La ruta no está en curso');

  const cobro = await prisma.$transaction(
    async (tx) => {
      const entrega = await tx.entrega.findUnique({ where: { paradaId: parada.id }, include: { documento: true } });
      const docs = await documentosPendientes(tx, s.empresaId, parada.clienteId);
      const docHoy = entrega?.documento?.id;
      docs.sort((a, b) => (a.id === docHoy ? -1 : b.id === docHoy ? 1 : 0));
      const pendienteTotal = docs.reduce((acc, d) => acc + aCentavos(d.saldo), 0);

      if (body.forma === 'CREDITO') {
        if (body.importeRecibidoCentavos !== 0) throw invalido('CREDITO_SIN_IMPORTE', 'Un cobro a crédito no recibe dinero');
        const cuenta = await cuentaCliente(tx, s.empresaId, parada.cliente, hoyEn(s.zonaHoraria));
        if (cuenta.saldoCentavos > cuenta.limiteCreditoCentavos) {
          throw conflicto('CREDITO_EXCEDIDO', 'El saldo del cliente supera su límite de crédito');
        }
        return tx.cobro.create({
          data: {
            empresaId: s.empresaId,
            clienteId: parada.clienteId,
            paradaId: parada.id,
            forma: 'CREDITO',
            importeRecibido: deCentavos(0),
            aplicado: deCentavos(0),
            cambio: deCentavos(0),
            registradoEn: new Date(body.registradoEn),
            registradoPorId: s.usuarioId,
          },
          include: { aplicaciones: true },
        });
      }

      if (body.importeRecibidoCentavos <= 0) throw invalido('IMPORTE_INVALIDO', 'El importe recibido debe ser mayor a cero');
      if (pendienteTotal === 0) throw invalido('SIN_SALDO_PENDIENTE', 'El cliente no tiene saldo pendiente');
      if (body.forma === 'TRANSFERENCIA' && body.importeRecibidoCentavos > pendienteTotal) {
        throw invalido('IMPORTE_EXCEDE_SALDO', 'Una transferencia no puede exceder el saldo pendiente');
      }

      let restante = body.importeRecibidoCentavos;
      const aplicaciones: { documentoId: string; importe: ReturnType<typeof deCentavos> }[] = [];
      for (const d of docs) {
        if (restante <= 0) break;
        const saldo = aCentavos(d.saldo);
        const aplicar = Math.min(restante, saldo);
        restante -= aplicar;
        const nuevoSaldo = saldo - aplicar;
        await tx.documento.update({
          where: { id: d.id },
          data: { saldo: deCentavos(nuevoSaldo), estado: nuevoSaldo === 0 ? 'PAGADO' : 'PARCIAL' },
        });
        aplicaciones.push({ documentoId: d.id, importe: deCentavos(aplicar) });
      }
      const aplicado = body.importeRecibidoCentavos - restante;

      return tx.cobro.create({
        data: {
          empresaId: s.empresaId,
          clienteId: parada.clienteId,
          paradaId: parada.id,
          forma: body.forma,
          importeRecibido: deCentavos(body.importeRecibidoCentavos),
          aplicado: deCentavos(aplicado),
          cambio: deCentavos(restante),
          registradoEn: new Date(body.registradoEn),
          registradoPorId: s.usuarioId,
          aplicaciones: { create: aplicaciones },
        },
        include: { aplicaciones: true },
      });
    },
    { isolationLevel: 'Serializable' },
  );

  res.status(201).json(mapCobro(cobro));
});
