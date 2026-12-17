"use server";

import { revalidatePath, updateTag } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/permissions";
import { registrarLog } from "@/lib/log";
import { fechaIsoADate, validarHastaExclusion, vencerExclusionesScrapper } from "@/lib/exclusiones-scrapper";
import { TAG_CACHE_TIENDANUBE } from "@/lib/tiendanube-cache";
import {
  actualizarPrecioVarianteTiendanube,
  traerVarianteTiendanube,
  traerVariantesConPrecioTiendanube,
  type VarianteConPrecioTN,
} from "@/lib/tiendanube";

// ---------- Log de Actividades de Analisis Informes ----------
// Se guarda en el log general (LogActividad). Entran las entradas con este prefijo (cargar,
// limpiar, publicar) y las que ya dejaba "Impactar cambios en TN": cada precio publicado y
// cada producto que pasó a Exclusiones al publicar.
const PREFIJO_LOG = "Scrapper › Analisis Informes:";
const PREFIJO_PRECIO_TN = "Precio en Tiendanube (Scrapper):";
const SUFIJO_EXCLUSION = "excluido al impactar en Tiendanube (no se le cambia el precio)";

export type ActividadInforme =
  | { tipo: "cargar"; archivo: string; productos: number }
  | { tipo: "limpiar"; archivo: string | null; productos: number };

export async function registrarActividadInforme(a: ActividadInforme) {
  const session = await requireAdmin();
  const archivo = String(a.archivo ?? "").slice(0, 200) || "sin nombre";
  const productos = Number.isInteger(a.productos) ? a.productos : 0;
  const detalle =
    a.tipo === "cargar"
      ? `${PREFIJO_LOG} cargó el informe "${archivo}" (${productos} productos)`
      : `${PREFIJO_LOG} limpió el informe "${archivo}" (${productos} productos)`;
  await registrarLog(prisma, {
    usuarioId: Number(session.user.id),
    accion: a.tipo === "cargar" ? "CREAR" : "ELIMINAR",
    entidad: "PRODUCTO",
    detalle,
  });
}

export type EntradaLogInforme = { id: number; fecha: string; usuario: string; detalle: string };

export async function listarLogAnalisisInformes(): Promise<EntradaLogInforme[]> {
  await requireAdmin();
  const logs = await prisma.logActividad.findMany({
    where: {
      OR: [
        { detalle: { startsWith: PREFIJO_LOG } },
        { detalle: { startsWith: PREFIJO_PRECIO_TN } },
        { detalle: { endsWith: SUFIJO_EXCLUSION } },
      ],
    },
    orderBy: { id: "desc" },
    take: 200,
    select: { id: true, fecha: true, detalle: true, usuario: { select: { nombre: true, apellido: true } } },
  });
  return logs.map((l) => ({
    id: l.id,
    fecha: l.fecha.toISOString(),
    usuario: `${l.usuario.nombre} ${l.usuario.apellido}`.trim(),
    detalle: (l.detalle ?? "").replace(PREFIJO_LOG, "").trim(),
  }));
}

async function configTiendanube() {
  const config = await prisma.tiendanubeConfig.findFirst({ orderBy: { updatedAt: "desc" } });
  if (!config) throw new Error("Tiendanube no está conectada.");
  return config;
}

// Precio de costo del sistema (Producto.precioCostoUnitario) por SKU interno, para la
// columna "Mayorista" de la alerta. Los SKU que no están en el sistema no vienen.
export async function costosPorSku(skus: string[]): Promise<Record<string, number>> {
  await requireAdmin();
  const lista = [...new Set(skus.map((s) => String(s).trim().toUpperCase()).filter(Boolean))].slice(0, 1000);
  if (!lista.length) return {};
  const productos = await prisma.producto.findMany({
    where: { skuInterno: { in: lista, mode: "insensitive" } },
    select: { skuInterno: true, precioCostoUnitario: true },
  });
  return Object.fromEntries(productos.map((p) => [p.skuInterno.toUpperCase(), Number(p.precioCostoUnitario)]));
}

// Variantes de la tienda con sus precios, para vincular las filas tildadas.
export async function listarVariantesTiendanube(): Promise<VarianteConPrecioTN[]> {
  await requireAdmin();
  const config = await configTiendanube();
  return traerVariantesConPrecioTiendanube(config.storeId, config.accessToken);
}

export type CambioPrecioTN = {
  productId: number;
  variantId: number;
  precioNuevo: number;
  nombre: string; // para el log y el resultado
  aplicarExclusion?: boolean; // "Aplicar a Exclusiones": tildarlo en Scrapper › Exclusiones si se publica bien
};

export type ResultadoCambioTN = {
  variantId: number;
  nombre: string;
  ok: boolean;
  detalle: string;
};

// "Impactar cambios en TN": publica el precio nuevo en cada variante elegida. Relee la
// variante justo antes para cambiar el precio que se ve hoy (promocional si está en oferta)
// y deja registro de cada cambio en el log de actividad.
// hastaExclusion: último día ("aaaa-mm-dd") de las exclusiones nuevas; obligatorio si
// alguna fila tiene "Aplicar a Exclusiones".
export async function impactarPreciosTiendanube(
  cambios: CambioPrecioTN[],
  hastaExclusion: string | null = null,
): Promise<ResultadoCambioTN[]> {
  const session = await requireAdmin();
  if (!Array.isArray(cambios) || cambios.length === 0) throw new Error("No hay productos para impactar.");
  if (cambios.some((c) => c.aplicarExclusion)) validarHastaExclusion(hastaExclusion);
  if (cambios.length > 200) throw new Error("Demasiados productos de una vez (máximo 200).");
  const repetidas = new Set<number>();
  for (const c of cambios) {
    if (!Number.isInteger(c.productId) || !Number.isInteger(c.variantId)) throw new Error("Producto de Tiendanube inválido.");
    if (!Number.isFinite(c.precioNuevo) || c.precioNuevo <= 0) throw new Error(`Precio inválido para ${c.nombre}.`);
    if (repetidas.has(c.variantId)) throw new Error(`${c.nombre} está elegido más de una vez.`);
    repetidas.add(c.variantId);
  }

  const config = await configTiendanube();
  const resultados: ResultadoCambioTN[] = [];

  for (const c of cambios) {
    const precioNuevo = Math.round(c.precioNuevo);
    try {
      const actual = await traerVarianteTiendanube(config.storeId, config.accessToken, c.productId, c.variantId);
      const campo = actual.precioPromocional !== null ? "promotional_price" : "price";
      const anterior = campo === "promotional_price" ? actual.precioPromocional : actual.precio;
      await actualizarPrecioVarianteTiendanube(config.storeId, config.accessToken, c.productId, c.variantId, campo, precioNuevo);

      const productoLocal = actual.sku
        ? await prisma.producto.findUnique({ where: { skuInterno: actual.sku }, select: { id: true } })
        : null;
      const texto = `${anterior === null ? "sin precio" : `$ ${anterior.toLocaleString("es-AR")}`} → $ ${precioNuevo.toLocaleString("es-AR")}${campo === "promotional_price" ? " (precio promocional)" : ""}`;
      await registrarLog(prisma, {
        usuarioId: Number(session.user.id),
        accion: "ACTUALIZAR",
        entidad: "PRODUCTO",
        entidadId: productoLocal?.id ?? null,
        detalle: `${PREFIJO_PRECIO_TN} ${c.nombre}${actual.sku ? ` [${actual.sku}]` : ""} ${texto}`,
      });
      const exclusion = c.aplicarExclusion
        ? await aplicarAExclusiones(actual.sku, hastaExclusion!, Number(session.user.id), c.nombre)
        : "";
      resultados.push({ variantId: c.variantId, nombre: c.nombre, ok: true, detalle: texto + exclusion });
    } catch (e) {
      resultados.push({
        variantId: c.variantId,
        nombre: c.nombre,
        ok: false,
        detalle: e instanceof Error ? e.message : "Error desconocido",
      });
    }
  }

  const publicados = resultados.filter((r) => r.ok).length;
  await registrarLog(prisma, {
    usuarioId: Number(session.user.id),
    accion: "ACTUALIZAR",
    entidad: "PRODUCTO",
    detalle: `${PREFIJO_LOG} publicados ${publicados} de ${resultados.length} precios en Tiendanube${
      publicados < resultados.length ? ` (${resultados.length - publicados} con error)` : ""
    }`,
  });

  // El catálogo mayorista guarda datos de Tiendanube por 10 minutos.
  updateTag(TAG_CACHE_TIENDANUBE);
  if (cambios.some((c) => c.aplicarExclusion)) revalidatePath("/scrapper/exclusiones");
  return resultados;
}

const PROVEEDOR_HYM = 5;

// "Aplicar a Exclusiones": tilda en Scrapper › Exclusiones los productos del catálogo HYM
// vinculados a ese SKU interno (el de la variante publicada). Los que ya estaban tildados
// conservan su fecha. Los nuevos quedan excluidos hasta el día "hasta" ("aaaa-mm-dd", inclusive).
// Devuelve el texto que se agrega al resultado de la fila.
async function aplicarAExclusiones(sku: string | null, hasta: string, usuarioId: number, nombre: string): Promise<string> {
  if (!sku) return " · ⚠ sin SKU en Tiendanube: no se pudo aplicar a Exclusiones";
  try {
    // Una exclusión ya vencida no cuenta como "ya estaba": se destilda y se vuelve a tildar.
    await vencerExclusionesScrapper();
    const filas = await prisma.historialStockMayorista.findMany({
      where: {
        proveedorId: PROVEEDOR_HYM,
        OR: [
          { producto: { skuInterno: { equals: sku, mode: "insensitive" } } },
          { skuInterno: { equals: sku, mode: "insensitive" } },
        ],
      },
      select: { id: true, excluidoScrapper: true, codigoHym: true, sku: true, productoId: true },
    });
    if (!filas.length) return " · ⚠ no está en el catálogo de HYM: no se aplicó a Exclusiones";

    const nuevas = filas.filter((f) => !f.excluidoScrapper);
    if (!nuevas.length) return " · ya estaba en Exclusiones";
    await prisma.historialStockMayorista.updateMany({
      where: { id: { in: nuevas.map((f) => f.id) } },
      data: { excluidoScrapper: true, excluidoScrapperDesde: new Date(), excluidoScrapperHasta: fechaIsoADate(hasta) },
    });
    await registrarLog(prisma, {
      usuarioId,
      accion: "ACTUALIZAR",
      entidad: "PRODUCTO",
      entidadId: nuevas[0].productoId,
      detalle: `Scrapper › Exclusiones: ${nombre} [${sku}] [HYM ${nuevas.map((f) => f.codigoHym ?? f.sku).join(", ")}] (hasta el ${hasta.split("-").reverse().join("/")}) ${SUFIJO_EXCLUSION}`,
    });
    return ` · aplicado a Exclusiones hasta el ${hasta.split("-").reverse().join("/")}`;
  } catch (e) {
    return ` · ⚠ no se pudo aplicar a Exclusiones (${e instanceof Error ? e.message : "error"})`;
  }
}
