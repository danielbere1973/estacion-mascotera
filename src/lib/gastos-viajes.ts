import { prisma } from "@/lib/prisma";

// Cada viaje de Logística > Costos/KM que terminó (finalizado o vencido) se carga como gasto en Gastos:
// categoría Combustible, tipo Variable, monto = costo del viaje, notas = vehículo, pagado por = quien manejó,
// fecha = la del viaje. Se marca el viaje (gastoCargadoAt) para no cargarlo dos veces, ni siquiera si después
// borran el gasto a mano. Los viajes sin costo (sin km o sin costo por km cargado) esperan hasta tenerlo.
export async function sincronizarGastosViajes(): Promise<number> {
  const ahora = new Date();
  const viajes = await prisma.seguimientoUbicacion.findMany({
    where: {
      gastoCargadoAt: null,
      kmRecorridos: { gt: 0 },
      OR: [{ finalizadoAt: { not: null } }, { venceAt: { lte: ahora } }],
    },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      createdAt: true,
      kmRecorridos: true,
      costoPorKm: true,
      usuarioId: true,
      usuario: { select: { vehiculo: { select: { auto: true, costoPorKm: true } } } },
    },
  });

  let creados = 0;
  for (const v of viajes) {
    // Mismo cálculo que el listado de Costos/KM (lib/recorridos-logistica.ts).
    const costoPorKm =
      v.costoPorKm != null ? Number(v.costoPorKm) : v.usuario.vehiculo ? Number(v.usuario.vehiculo.costoPorKm) : 0;
    const monto = Math.round(v.kmRecorridos * costoPorKm * 100) / 100;
    if (monto <= 0) continue;

    // Fecha del viaje en Argentina, guardada como las fechas cargadas a mano en Gastos (medianoche UTC).
    const dia = v.createdAt.toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });

    await prisma.$transaction(async (tx) => {
      // Si otro pedido ya lo tomó, no hace nada.
      const { count } = await tx.seguimientoUbicacion.updateMany({
        where: { id: v.id, gastoCargadoAt: null },
        data: { gastoCargadoAt: ahora },
      });
      if (count === 0) return;
      await tx.gasto.create({
        data: {
          categoriaGasto: "Combustible",
          tipoGasto: "VARIABLE",
          esFijo: false,
          monto,
          descripcion: v.usuario.vehiculo?.auto || "Vehículo sin cargar",
          fechaGasto: new Date(`${dia}T00:00:00Z`),
          usuarioId: v.usuarioId,
          pagadoPorId: v.usuarioId,
          seguimientoId: v.id,
        },
      });
      creados++;
    });
  }
  return creados;
}
