// Pasa la comisión cargada en cada pago de venta (PagoVenta.comision, campo que se sacó de la interfaz)
// a "Costos de cobranza" (CostoVenta), un costo por pago.
//
// Si la venta ya tiene un costo de cobranza por el mismo importe (±0,01), se considera que esa comisión
// ya estaba cargada y no se duplica. Cada costo existente cubre a un solo pago. Por eso el script se
// puede volver a correr sin duplicar nada.
//
// Uso:
//   npx.cmd tsx --env-file=.env scripts/migrar-comision-pagos-a-costos.ts            (solo muestra)
//   npx.cmd tsx --env-file=.env scripts/migrar-comision-pagos-a-costos.ts --aplicar  (escribe en la base)
//   --excluir=170,186  saltea esos pagos (ids de PagoVenta)
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const aplicar = process.argv.includes("--aplicar");
const excluir = new Set(
  (process.argv.find((a) => a.startsWith("--excluir="))?.split("=")[1] ?? "")
    .split(",")
    .filter(Boolean)
    .map(Number)
);

const fmtFecha = (d: Date) =>
  `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(d.getUTCFullYear()).slice(-2)}`;

async function main() {
  const pagos = await prisma.pagoVenta.findMany({
    where: { comision: { gt: 0 } },
    include: { venta: { include: { costos: true } } },
    orderBy: [{ ventaId: "asc" }, { fechaPago: "asc" }, { id: "asc" }],
  });

  // Costos ya usados para "cubrir" un pago, por venta.
  const usados = new Set<number>();
  const aCrear: { pagoId: number; ventaId: number; concepto: string; monto: number }[] = [];

  for (const p of pagos) {
    const comision = Math.round(Number(p.comision) * 100) / 100;
    if (excluir.has(p.id)) {
      console.log(`- Pago ${p.id} (venta ${p.ventaId}): excluido a mano, comisión ${comision}`);
      continue;
    }
    const existente = p.venta.costos.find(
      (c) => !usados.has(c.id) && Math.abs(Number(c.montoCalculado) - comision) <= 0.01
    );
    if (existente) {
      usados.add(existente.id);
      console.log(`= Pago ${p.id} (venta ${p.ventaId}): ya cargado como "${existente.concepto}" (${existente.montoCalculado})`);
      continue;
    }
    const concepto = `Comisión ${p.medioPago} (pago ${fmtFecha(p.fechaPago)})`;
    aCrear.push({ pagoId: p.id, ventaId: p.ventaId, concepto, monto: comision });
    console.log(`+ Pago ${p.id} (venta ${p.ventaId}): crear "${concepto}" por ${comision}`);
  }

  const total = aCrear.reduce((acc, c) => acc + c.monto, 0);
  console.log(`\nA crear: ${aCrear.length} costos, total $ ${total.toFixed(2)}`);

  if (!aplicar) {
    console.log("Modo prueba: no se escribió nada. Correr con --aplicar para guardar.");
    return;
  }

  await prisma.$transaction(
    aCrear.map((c) =>
      prisma.costoVenta.create({
        data: { ventaId: c.ventaId, concepto: c.concepto, esPorcentaje: false, valor: c.monto, montoCalculado: c.monto },
      })
    )
  );
  console.log(`Listo: se crearon ${aCrear.length} costos de cobranza.`);
}

main().finally(() => prisma.$disconnect());
