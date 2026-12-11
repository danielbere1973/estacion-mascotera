/**
 * Corrige el campo `contenido` de productos donde el nombre indica el peso real
 * de la bolsa (ej. "15KG") pero `contenido` quedó mal cargado en 1.
 * Lista confirmada manualmente por Daniel (2026-12-11).
 *
 * Ejecutar con: npx tsx scripts/fix-contenido-bolsas-kg.ts
 */

import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();

const CORRECCIONES: { sku: string; contenido: number }[] = [
  { sku: "AA74", contenido: 15 },
  { sku: "AA93", contenido: 15 },
  { sku: "AC65", contenido: 15 },
  { sku: "AC79", contenido: 20 },
  { sku: "AC81", contenido: 20 },
  { sku: "AC82", contenido: 20 },
  { sku: "AC93", contenido: 12 },
  { sku: "AC94", contenido: 12 },
  { sku: "AC95", contenido: 15 },
  { sku: "AC96", contenido: 15 },
  { sku: "AC98", contenido: 15 },
  { sku: "AD09", contenido: 10 },
  { sku: "AD29", contenido: 15 },
  { sku: "AD30", contenido: 15 },
  { sku: "AD37", contenido: 15 },
  { sku: "AD55", contenido: 15 },
  { sku: "AD58", contenido: 15 },
  { sku: "AD61", contenido: 15 },
  { sku: "AD83", contenido: 15 },
  { sku: "AE23", contenido: 15 },
  { sku: "AE30", contenido: 20 },
  { sku: "AE62", contenido: 12 },
  { sku: "AH80", contenido: 20 },
  { sku: "AH81", contenido: 15 },
  { sku: "AH82", contenido: 20 },
  { sku: "AH85", contenido: 10 },
  { sku: "AI01", contenido: 15 },
  { sku: "AI64", contenido: 15 },
  { sku: "AI67", contenido: 20 },
  { sku: "AI68", contenido: 20 },
  { sku: "AI69", contenido: 15 },
  { sku: "AI70", contenido: 20 },
  { sku: "AI91", contenido: 15 },
  { sku: "AS23", contenido: 15 },
  { sku: "AS24", contenido: 15 },
  { sku: "AS26", contenido: 15 },
  { sku: "AS27", contenido: 15 },
  { sku: "AS29", contenido: 20 },
  { sku: "AS37", contenido: 15 },
  { sku: "AS56", contenido: 20 },
];

async function main() {
  let actualizados = 0;
  let saltados = 0;

  for (const { sku, contenido } of CORRECCIONES) {
    const producto = await db.producto.findUnique({ where: { skuInterno: sku } });
    if (!producto) {
      console.log(`⚠️  ${sku}: no encontrado, salteado.`);
      saltados++;
      continue;
    }
    if (Number(producto.contenido) !== 1) {
      console.log(`⚠️  ${sku}: contenido actual es ${producto.contenido} (no 1), salteado para revisar a mano.`);
      saltados++;
      continue;
    }

    await db.producto.update({ where: { id: producto.id }, data: { contenido } });
    console.log(`✅ ${sku} (${producto.nombre}): contenido 1 → ${contenido}`);
    actualizados++;
  }

  console.log(`\n${actualizados} actualizados, ${saltados} salteados de ${CORRECCIONES.length} totales.`);
}

main().catch(console.error).finally(() => db.$disconnect());
