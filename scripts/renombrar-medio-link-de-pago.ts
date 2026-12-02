// Renombra el medio de pago "Link de Pago" a "Open Pay" en:
// - Admin > Medios de pago (MedioPago.nombre)
// - Ventas (Venta.medioPago) y pagos de ventas (PagoVenta.medioPago): solo los que dicen exactamente
//   "Link de Pago" ("Meli Link de Pago" es otro medio y no se toca)
// - Costos de cobranza generados con ese nombre ("Comisión Link de Pago ...")
// No toca textos libres (descripciones de pagos).
//
// Uso:
//   npx.cmd tsx --env-file=.env scripts/renombrar-medio-link-de-pago.ts            (solo muestra)
//   npx.cmd tsx --env-file=.env scripts/renombrar-medio-link-de-pago.ts --aplicar  (escribe en la base)
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const aplicar = process.argv.includes("--aplicar");
const VIEJO = "Link de Pago";
const NUEVO = "Open Pay";

async function main() {
  // Si ya existen los dos medios, renombrar chocaría con el nombre único.
  const existeNuevo = await prisma.medioPago.findUnique({ where: { nombre: NUEVO } });
  const existeViejo = await prisma.medioPago.findUnique({ where: { nombre: VIEJO } });
  if (existeNuevo && existeViejo) throw new Error(`Ya existe un medio de pago "${NUEVO}" (id ${existeNuevo.id}): revisar a mano.`);

  const conteo = {
    medios: await prisma.medioPago.count({ where: { nombre: VIEJO } }),
    ventas: await prisma.venta.count({ where: { medioPago: VIEJO } }),
    pagos: await prisma.pagoVenta.count({ where: { medioPago: VIEJO } }),
    costos: await prisma.costoVenta.count({ where: { concepto: { startsWith: `Comisión ${VIEJO}` } } }),
  };
  console.log("A cambiar:", conteo);

  if (!aplicar) {
    console.log("Modo prueba: no se escribió nada. Correr con --aplicar para guardar.");
    return;
  }

  const costos = await prisma.costoVenta.findMany({
    where: { concepto: { startsWith: `Comisión ${VIEJO}` } },
    select: { id: true, concepto: true },
  });

  const [medios, ventas, pagos] = await prisma.$transaction([
    prisma.medioPago.updateMany({ where: { nombre: VIEJO }, data: { nombre: NUEVO } }),
    prisma.venta.updateMany({ where: { medioPago: VIEJO }, data: { medioPago: NUEVO } }),
    prisma.pagoVenta.updateMany({ where: { medioPago: VIEJO }, data: { medioPago: NUEVO } }),
    ...costos.map((c) =>
      prisma.costoVenta.update({
        where: { id: c.id },
        data: { concepto: c.concepto.replace(`Comisión ${VIEJO}`, `Comisión ${NUEVO}`) },
      })
    ),
  ]);
  console.log(
    `Listo: ${medios.count} medio de pago, ${ventas.count} ventas, ${pagos.count} pagos y ${costos.length} costos de cobranza.`
  );
}

main().finally(() => prisma.$disconnect());
