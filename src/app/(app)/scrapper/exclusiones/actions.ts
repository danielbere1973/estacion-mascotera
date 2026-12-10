"use server";

import { revalidatePath } from "next/cache";
import type { ComprarEn } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/permissions";
import { registrarLog } from "@/lib/log";
import { fechaIsoADate, hoyArgentinaIso } from "@/lib/exclusiones-scrapper";
import { traerVariantesConPrecioTiendanube } from "@/lib/tiendanube";

const PROVEEDOR_HYM = 5;

export type PrecioPublicado = { precio: number; oferta: boolean };

// Columna "Precio hoy publicado": el precio que se ve hoy en la tienda (el promocional si
// está en oferta) por SKU interno, en mayúsculas. Se lee al momento de Tiendanube (sin
// caché); la pantalla lo pide después de cargar porque traer el catálogo tarda unos segundos.
export async function preciosPublicadosPorSku(): Promise<Record<string, PrecioPublicado>> {
  await requireAdmin();
  const config = await prisma.tiendanubeConfig.findFirst({ orderBy: { updatedAt: "desc" } });
  if (!config) throw new Error("Tiendanube no está conectada.");
  const variantes = await traerVariantesConPrecioTiendanube(config.storeId, config.accessToken);
  const precios: Record<string, PrecioPublicado> = {};
  for (const v of variantes) {
    const sku = v.sku?.toUpperCase();
    const precio = v.precioPromocional ?? v.precio;
    if (!sku || precio === null || sku in precios) continue;
    precios[sku] = { precio, oferta: v.precioPromocional !== null };
  }
  return precios;
}

// Tilda o destilda un producto del catálogo HYM en Scrapper › Exclusiones. Los tildados
// conservan su precio en Tiendanube cuando corre el sync diario de HYM. Al tildarlo
// arranca como "Eterno" (sin fecha de fin); la fecha se elige en la columna "Hasta".
export async function marcarExclusionScrapper(id: number, excluido: boolean) {
  const session = await requireAdmin();
  if (!Number.isInteger(id)) throw new Error("Producto inválido.");

  const fila = await prisma.historialStockMayorista.findFirst({
    where: { id, proveedorId: PROVEEDOR_HYM },
    select: { id: true, nombre: true, tamanios: true, codigoHym: true, sku: true, productoId: true },
  });
  if (!fila) throw new Error("El producto no está en el catálogo de HYM.");

  // Al destildar se conserva excluidoScrapperDesde: es la "Fecha Excluído" (última vez que se excluyó).
  await prisma.historialStockMayorista.update({
    where: { id },
    data: { excluidoScrapper: excluido, ...(excluido ? { excluidoScrapperDesde: new Date() } : {}), excluidoScrapperHasta: null },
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

const NOMBRES_COMPRAR_EN: Record<ComprarEn, string> = { HYM: "HyM", KF: "KF", OTRO: "Otro" };

// Columna "Comprar en" de Scrapper › Exclusiones: dónde conviene comprar el producto
// excluido (HyM, KF u Otro), o null para dejarla sin elegir.
export async function fijarComprarEnExclusionScrapper(id: number, comprarEn: ComprarEn | null) {
  const session = await requireAdmin();
  if (!Number.isInteger(id)) throw new Error("Producto inválido.");
  if (comprarEn !== null && !(comprarEn in NOMBRES_COMPRAR_EN)) throw new Error("Opción inválida.");

  const fila = await prisma.historialStockMayorista.findFirst({
    where: { id, proveedorId: PROVEEDOR_HYM },
    select: { nombre: true, tamanios: true, codigoHym: true, sku: true, productoId: true, excluidoScrapper: true },
  });
  if (!fila) throw new Error("El producto no está en el catálogo de HYM.");
  if (!fila.excluidoScrapper) throw new Error("Primero hay que tildar el producto como excluido.");

  await prisma.historialStockMayorista.update({
    where: { id },
    data: { excluidoScrapperComprarEn: comprarEn },
  });

  const nombre = [fila.nombre, fila.tamanios].filter(Boolean).join(" ");
  await registrarLog(prisma, {
    usuarioId: Number(session.user.id),
    accion: "ACTUALIZAR",
    entidad: "PRODUCTO",
    entidadId: fila.productoId,
    detalle: `Scrapper › Exclusiones: ${nombre || "producto"} [HYM ${fila.codigoHym ?? fila.sku}] comprar en ${
      comprarEn ? NOMBRES_COMPRAR_EN[comprarEn] : "(sin elegir)"
    }`,
  });

  revalidatePath("/scrapper/exclusiones");
}

// Columna "Hasta" de Scrapper › Exclusiones: último día (inclusive) en que vale la exclusión
// ("aaaa-mm-dd"), o null para "Eterno". Desde el día siguiente se destilda sola.
export async function fijarHastaExclusionScrapper(id: number, hasta: string | null) {
  const session = await requireAdmin();
  if (!Number.isInteger(id)) throw new Error("Producto inválido.");
  if (hasta !== null) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(hasta) || Number.isNaN(fechaIsoADate(hasta).getTime())) {
      throw new Error("Fecha inválida.");
    }
    if (hasta < hoyArgentinaIso()) throw new Error("La fecha no puede ser anterior a hoy.");
  }

  const fila = await prisma.historialStockMayorista.findFirst({
    where: { id, proveedorId: PROVEEDOR_HYM },
    select: { nombre: true, tamanios: true, codigoHym: true, sku: true, productoId: true, excluidoScrapper: true },
  });
  if (!fila) throw new Error("El producto no está en el catálogo de HYM.");
  if (!fila.excluidoScrapper) throw new Error("Primero hay que tildar el producto como excluido.");

  await prisma.historialStockMayorista.update({
    where: { id },
    data: { excluidoScrapperHasta: hasta === null ? null : fechaIsoADate(hasta) },
  });

  const nombre = [fila.nombre, fila.tamanios].filter(Boolean).join(" ");
  const fechaTexto = hasta === null ? "Eterno (sin fecha de fin)" : `hasta el ${hasta.split("-").reverse().join("/")}`;
  await registrarLog(prisma, {
    usuarioId: Number(session.user.id),
    accion: "ACTUALIZAR",
    entidad: "PRODUCTO",
    entidadId: fila.productoId,
    detalle: `Scrapper › Exclusiones: ${nombre || "producto"} [HYM ${fila.codigoHym ?? fila.sku}] excluido ${fechaTexto}`,
  });

  revalidatePath("/scrapper/exclusiones");
}
