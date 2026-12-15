// Carga en Gastos (Combustible) los viajes de Logística > Costos/KM que ya terminaron y no tienen gasto.
// Después de esto la app los carga sola (lib/gastos-viajes.ts).
//   npx.cmd tsx scripts/cargar-gastos-viajes.ts            -> solo muestra qué cargaría
//   npx.cmd tsx scripts/cargar-gastos-viajes.ts --aplicar  -> los carga
import { prisma } from "../src/lib/prisma";
import { sincronizarGastosViajes } from "../src/lib/gastos-viajes";

async function main() {
  const aplicar = process.argv.includes("--aplicar");
  const ahora = new Date();

  const combustibleExistentes = await prisma.gasto.findMany({
    where: { categoriaGasto: "Combustible" },
    select: { id: true, fechaGasto: true, monto: true, descripcion: true, seguimientoId: true },
  });
  console.log(`Gastos de Combustible que ya hay: ${combustibleExistentes.length}`);
  for (const g of combustibleExistentes)
    console.log(`  #${g.id} ${g.fechaGasto.toISOString().slice(0, 10)} $${g.monto} ${g.descripcion ?? ""} viaje=${g.seguimientoId ?? "-"}`);

  const viajes = await prisma.seguimientoUbicacion.findMany({
    where: { gastoCargadoAt: null },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      createdAt: true,
      finalizadoAt: true,
      venceAt: true,
      kmRecorridos: true,
      costoPorKm: true,
      usuario: { select: { nombre: true, apellido: true, vehiculo: { select: { auto: true, costoPorKm: true } } } },
    },
  });
  console.log(`\nViajes sin gasto cargado: ${viajes.length}`);
  let total = 0;
  for (const v of viajes) {
    const enCurso = !v.finalizadoAt && v.venceAt > ahora;
    const cpk = v.costoPorKm != null ? Number(v.costoPorKm) : v.usuario.vehiculo ? Number(v.usuario.vehiculo.costoPorKm) : 0;
    const monto = Math.round(v.kmRecorridos * cpk * 100) / 100;
    const carga = !enCurso && monto > 0;
    if (carga) total += monto;
    console.log(
      `  viaje #${v.id} ${v.createdAt.toISOString()} ${v.usuario.nombre} ${v.usuario.apellido} ` +
        `${v.kmRecorridos.toFixed(2)} km x $${cpk} = $${monto} (${v.usuario.vehiculo?.auto ?? "sin auto"})` +
        (carga ? "" : enCurso ? "  -> en curso, después" : "  -> sin costo, no se carga")
    );
  }
  console.log(`Total a cargar: $${total.toFixed(2)}`);

  if (aplicar) {
    const creados = await sincronizarGastosViajes();
    console.log(`\nGastos creados: ${creados}`);
  } else {
    console.log("\nModo prueba: no se cargó nada. Usar --aplicar para cargarlos.");
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
