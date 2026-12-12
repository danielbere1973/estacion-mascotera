import { prisma } from "@/lib/prisma";

const PROVEEDOR_HYM = 5;

const diaArgentina = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });

// Hoy en Argentina como "aaaa-mm-dd".
export function hoyArgentinaIso(): string {
  return diaArgentina.format(new Date());
}

// "aaaa-mm-dd" → Date a la medianoche UTC, como guarda Prisma un campo @db.Date.
export function fechaIsoADate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

// La fecha "Hasta" de una exclusión es obligatoria: "aaaa-mm-dd" válida y no anterior a hoy.
export function validarHastaExclusion(hasta: string | null | undefined): asserts hasta is string {
  if (!hasta) throw new Error("Falta la fecha Hasta de la exclusión.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(hasta) || Number.isNaN(fechaIsoADate(hasta).getTime())) {
    throw new Error("Fecha Hasta inválida.");
  }
  if (hasta < hoyArgentinaIso()) throw new Error("La fecha Hasta no puede ser anterior a hoy.");
}

// Scrapper › Exclusiones: cada exclusión vale hasta el día indicado en
// excluidoScrapperHasta inclusive (es obligatorio al excluir). Desde el día siguiente se destilda
// sola. Se llama antes de leer las exclusiones (sync diario de HYM, la pantalla de
// Exclusiones y "Aplicar a Exclusiones"), así nunca se usa una exclusión vencida.
// Devuelve cuántas destildó.
export async function vencerExclusionesScrapper(): Promise<number> {
  const { count } = await prisma.historialStockMayorista.updateMany({
    where: {
      proveedorId: PROVEEDOR_HYM,
      excluidoScrapper: true,
      excluidoScrapperHasta: { lt: fechaIsoADate(hoyArgentinaIso()) },
    },
    // excluidoScrapperDesde se conserva: es la columna "Fecha Excluído" (última vez que se excluyó).
    data: { excluidoScrapper: false, excluidoScrapperHasta: null },
  });
  return count;
}
