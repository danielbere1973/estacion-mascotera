"use server";

import { revalidatePath } from "next/cache";
import type { ComprarEn } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/permissions";
import { registrarLog } from "@/lib/log";
import { fechaIsoADate, validarHastaExclusion } from "@/lib/exclusiones-scrapper";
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
// conservan su precio en Tiendanube cuando corre el sync diario de HYM. Al tildarlo es
// obligatorio el último día de la exclusión (columna "Hasta", "aaaa-mm-dd").
export async function marcarExclusionScrapper(id: number, excluido: boolean, hasta: string | null = null) {
  const session = await requireAdmin();
  if (!Number.isInteger(id)) throw new Error("Producto inválido.");
  if (excluido) validarHastaExclusion(hasta);

  const fila = await prisma.historialStockMayorista.findFirst({
    where: { id, proveedorId: PROVEEDOR_HYM },
    select: { id: true, nombre: true, tamanios: true, codigoHym: true, sku: true, productoId: true },
  });
  if (!fila) throw new Error("El producto no está en el catálogo de HYM.");

  // Al destildar se conserva excluidoScrapperDesde: es la "Fecha Excluído" (última vez que se excluyó).
  await prisma.historialStockMayorista.update({
    where: { id },
    data: excluido
      ? { excluidoScrapper: true, excluidoScrapperDesde: new Date(), excluidoScrapperHasta: fechaIsoADate(hasta!) }
      : { excluidoScrapper: false, excluidoScrapperHasta: null },
  });

  const nombre = [fila.nombre, fila.tamanios].filter(Boolean).join(" ");
  await registrarLog(prisma, {
    usuarioId: Number(session.user.id),
    accion: "ACTUALIZAR",
    entidad: "PRODUCTO",
    entidadId: fila.productoId,
    detalle: `Scrapper › Exclusiones: ${nombre || "producto"} [HYM ${fila.codigoHym ?? fila.sku}] ${
      excluido
        ? `excluido hasta el ${hasta!.split("-").reverse().join("/")} (no se le cambia el precio en Tiendanube)`
        : "vuelve a actualizarse en Tiendanube"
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
// ("aaaa-mm-dd"), obligatorio. Desde el día siguiente se destilda sola.
export async function fijarHastaExclusionScrapper(id: number, hasta: string) {
  const session = await requireAdmin();
  if (!Number.isInteger(id)) throw new Error("Producto inválido.");
  validarHastaExclusion(hasta);

  const fila = await prisma.historialStockMayorista.findFirst({
    where: { id, proveedorId: PROVEEDOR_HYM },
    select: { nombre: true, tamanios: true, codigoHym: true, sku: true, productoId: true, excluidoScrapper: true },
  });
  if (!fila) throw new Error("El producto no está en el catálogo de HYM.");
  if (!fila.excluidoScrapper) throw new Error("Primero hay que tildar el producto como excluido.");

  await prisma.historialStockMayorista.update({
    where: { id },
    data: { excluidoScrapperHasta: fechaIsoADate(hasta) },
  });

  const nombre = [fila.nombre, fila.tamanios].filter(Boolean).join(" ");
  const fechaTexto = `hasta el ${hasta.split("-").reverse().join("/")}`;
  await registrarLog(prisma, {
    usuarioId: Number(session.user.id),
    accion: "ACTUALIZAR",
    entidad: "PRODUCTO",
    entidadId: fila.productoId,
    detalle: `Scrapper › Exclusiones: ${nombre || "producto"} [HYM ${fila.codigoHym ?? fila.sku}] excluido ${fechaTexto}`,
  });

  revalidatePath("/scrapper/exclusiones");
}
