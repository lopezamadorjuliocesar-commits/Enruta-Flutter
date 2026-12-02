import { Prisma } from '@prisma/client';

/** Decimal(12,2) → centavos enteros. */
export function aCentavos(d: Prisma.Decimal | number | null | undefined): number {
  if (d === null || d === undefined) return 0;
  return new Prisma.Decimal(d).mul(100).toDecimalPlaces(0).toNumber();
}

/** Centavos enteros → Decimal con 2 decimales. */
export function deCentavos(c: number): Prisma.Decimal {
  return new Prisma.Decimal(Math.round(c)).div(100);
}
