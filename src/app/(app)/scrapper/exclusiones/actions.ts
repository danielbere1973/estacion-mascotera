"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/permissions";
import { registrarLog } from "@/lib/log";

const PROVEEDOR_HYM = 5;

// Tilda o destilda un producto del catálogo HYM en Scrapper › Exclusiones. Los tildados
// conservan su precio en Tiendanube cuando corre el sync diario de HYM.
export async function marcarExclusionScrapper(id: number, excluido: boolean) {
  const session = await requireAdmin();
  if (!Number.isInteger(id)) throw new Error("Producto inválido.");

  const fila = await prisma.historialStockMayorista.findFirst({
    where: { id, proveedorId: PROVEEDOR_HYM },
    select: { id: true, nombre: true, tamanios: true, codigoHym: true, sku: true, productoId: true },
  });
  if (!fila) throw new Error("El producto no está en el catálogo de HYM.");

  await prisma.historialStockMayorista.update({
    where: { id },
    data: { excluidoScrapper: excluido, excluidoScrapperDesde: excluido ? new Date() : null },
  });

  const nombre = [fila.nombre, fila.tamanios].filter(Boolean).join(" ");
  await registrarLog(prisma, {
    usuarioId: Number(session.user.id),
    accion: "ACTUALIZAR",
    entidad: "PRODUCTO",
    entidadId: fila.productoId,
    detalle: `Scrapper › Exclusiones: ${nombre || "producto"} [HYM ${fila.codigoHym ?? fila.sku}] ${
      excluido ? "excluido (no se le cambia el precio en Tiendanube)" : "vuelve a actualizarse en Tiendanube"
    }`,
  });

  revalidatePath("/scrapper/exclusiones");
}
