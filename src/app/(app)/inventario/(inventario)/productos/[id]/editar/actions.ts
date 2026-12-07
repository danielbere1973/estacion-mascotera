"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/permissions";
import { registrarLog } from "@/lib/log";
import { PREFIJO_AJUSTE_STOCK } from "./ajuste-stock";

// Pone el stock del producto en la cantidad contada y deja registro en el log de actividad.
// No toca compras, gastos ni cashflow.
export async function ajustarStockProducto(formData: FormData) {
  const session = await requireAdmin("INVENTARIO");

  const productoId = Number(formData.get("productoId"));
  const stockNuevo = Number(formData.get("stockNuevo"));
  const motivo = formData.get("motivo")?.toString().trim() || null;

  if (!productoId) throw new Error("Datos inválidos.");
  if (!Number.isInteger(stockNuevo) || stockNuevo < 0) {
    throw new Error("La cantidad tiene que ser un número entero, 0 o más.");
  }

  await prisma.$transaction(async (tx) => {
    const producto = await tx.producto.findUniqueOrThrow({
      where: { id: productoId },
      select: { nombre: true, stockActual: true },
    });
    if (producto.stockActual === stockNuevo) return;

    const diferencia = stockNuevo - producto.stockActual;
    await tx.producto.update({
      where: { id: productoId },
      data: { stockActual: stockNuevo },
    });

    await registrarLog(tx, {
      usuarioId: Number(session.user.id),
      accion: "ACTUALIZAR",
      entidad: "PRODUCTO",
      entidadId: productoId,
      detalle:
        `${PREFIJO_AJUSTE_STOCK} ${producto.nombre} ${producto.stockActual} → ${stockNuevo} ` +
        `(${diferencia > 0 ? "+" : ""}${diferencia})` +
        (motivo ? ` — ${motivo}` : ""),
    });
  });

  revalidatePath(`/inventario/productos/${productoId}/editar`);
  revalidatePath("/inventario");
  revalidatePath("/");
}

export async function agregarProveedorProducto(formData: FormData) {
  await requireAdmin("INVENTARIO");

  const productoId = Number(formData.get("productoId"));
  const proveedorId = Number(formData.get("proveedorId"));
  const sku = formData.get("sku")?.toString().trim() || null;
  const precioCosto = Number(formData.get("precioCosto") || 0);

  if (!productoId || !proveedorId) throw new Error("Datos inválidos.");

  if (!sku) throw new Error("Debe ingresar el SKU del proveedor.");

  await prisma.historialStockMayorista.upsert({
    where: { proveedorId_sku: { proveedorId, sku } },
    update: { productoId, precioCostoScraped: precioCosto, activo: true },
    create: {
      proveedorId,
      productoId,
      sku,
      precioCostoScraped: precioCosto,
      activo: true,
    },
  });

  revalidatePath(`/inventario/productos/${productoId}/editar`);
  revalidatePath("/inventario");
}

export async function quitarProveedorProducto(formData: FormData) {
  await requireAdmin("INVENTARIO");

  const historialId = Number(formData.get("historialId"));
  const productoId = Number(formData.get("productoId"));
  if (!historialId) throw new Error("Datos inválidos.");

  await prisma.historialStockMayorista.update({
    where: { id: historialId },
    data: { productoId: null },
  });

  revalidatePath(`/inventario/productos/${productoId}/editar`);
  revalidatePath("/inventario");
}
