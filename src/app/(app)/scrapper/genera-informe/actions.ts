"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/permissions";
import { traerVariantesConPrecioTiendanube } from "@/lib/tiendanube";
import { precioVisible } from "@/lib/scrapper/vincular-tn";
import { tokenMercadoLibre } from "@/lib/mercadolibre";
import { leerMercadoLibre, leerMisPichos, leerPuppis, type LecturaPrecio } from "@/lib/precios-mercado/leer";
import type { EstadoPrecioEm, FilaInformeGuardada, FilaLeida, Sitio } from "@/lib/precios-mercado/calculo";

// ---------- Generar el informe (lo maneja el navegador por pasos, para la barra de progreso) ----------

// Paso 1: los vínculos activos con tu precio de Tiendanube (precio que ve el cliente: el
// promocional si está en oferta). Los precios de la competencia vienen en blanco.
export async function prepararInforme(): Promise<FilaLeida[]> {
  await requireAdmin();
  const config = await prisma.tiendanubeConfig.findFirst({ orderBy: { updatedAt: "desc" } });
  if (!config) throw new Error("Tiendanube no está conectada.");
  const [vinculos, variantes] = await Promise.all([
    prisma.vinculoPrecioMercado.findMany({ where: { activo: true }, orderBy: [{ marca: "asc" }, { producto: "asc" }, { id: "asc" }] }),
    traerVariantesConPrecioTiendanube(config.storeId, config.accessToken),
  ]);
  if (!vinculos.length) throw new Error("No hay vínculos cargados: agregalos en Vínculos.");
  const porSku = new Map(variantes.filter((v) => v.sku).map((v) => [v.sku!.toUpperCase(), v]));

  return vinculos.map((v) => {
    let estadoEm: EstadoPrecioEm = "ok";
    let precioEm: number | null = null;
    if (!v.skuInterno) estadoEm = "sin-sku";
    else {
      const variante = porSku.get(v.skuInterno.toUpperCase());
      if (!variante) estadoEm = "sku-no-encontrado";
      else {
        precioEm = precioVisible(variante);
        if (precioEm === null) estadoEm = "sin-precio";
        else if (variante.stock != null && variante.stock <= 0) estadoEm = "sin-stock";
      }
    }
    return {
      vinculoId: v.id,
      sku: v.skuInterno,
      segmento: v.segmento,
      marca: v.marca,
      producto: v.producto,
      presentacion: v.presentacion,
      precioEm,
      estadoEm,
      puppis: null,
      ml: null,
      misPichos: null,
      errores: [],
    };
  });
}

export type PreciosCompetencia = Pick<FilaLeida, "vinculoId" | "puppis" | "ml" | "misPichos" | "errores">;

// Paso 2 (por tandas): lee Puppis, Mercado Libre y Mis Pichos de cada vínculo.
export async function leerLoteCompetencia(ids: number[]): Promise<PreciosCompetencia[]> {
  await requireAdmin();
  if (!Array.isArray(ids) || ids.length > 10) throw new Error("Tanda inválida.");
  const vinculos = await prisma.vinculoPrecioMercado.findMany({ where: { id: { in: ids } } });
  let token: string | null = null;
  if (vinculos.some((v) => v.urlMercadoLibre)) {
    try {
      token = await tokenMercadoLibre();
    } catch {
      token = null; // queda como "Mercado Libre no está conectado" en cada fila
    }
  }

  return Promise.all(
    vinculos.map(async (v) => {
      const [puppis, ml, misPichos] = await Promise.all([
        v.urlPuppis ? leerPuppis(v.urlPuppis) : null,
        v.urlMercadoLibre ? leerMercadoLibre(v.urlMercadoLibre, token) : null,
        v.urlMisPichos ? leerMisPichos(v.urlMisPichos) : null,
      ]);
      const errores: FilaLeida["errores"] = [];
      const anotar = (sitio: Sitio, l: LecturaPrecio | null) => {
        if (l?.error) errores.push({ sitio, detalle: l.error });
        return l?.precio ?? null;
      };
      return {
        vinculoId: v.id,
        puppis: anotar("puppis", puppis),
        ml: anotar("ml", ml),
        misPichos: anotar("misPichos", misPichos),
        errores,
      };
    }),
  );
}

// Paso 3: guarda los precios de este informe y devuelve los del anterior (para las alertas de aumentos).
export async function guardarInforme(
  filas: FilaInformeGuardada[],
): Promise<{ fecha: string; filas: FilaInformeGuardada[] } | null> {
  const session = await requireAdmin();
  const anterior = await prisma.informePreciosMercado.findFirst({ orderBy: { fecha: "desc" } });
  await prisma.informePreciosMercado.create({
    data: {
      usuarioId: Number(session.user.id),
      filasJson: filas.map((f) => ({ vinculoId: f.vinculoId, sku: f.sku, precioEm: f.precioEm })),
    },
  });
  revalidatePath("/scrapper/genera-informe");
  return anterior ? { fecha: anterior.fecha.toISOString(), filas: anterior.filasJson as FilaInformeGuardada[] } : null;
}

// ---------- Vínculos ----------

export type DatosVinculo = {
  id?: number;
  skuInterno: string;
  segmento: string;
  marca: string;
  producto: string;
  presentacion: string;
  urlPuppis: string;
  urlMisPichos: string;
  urlMercadoLibre: string;
  activo: boolean;
};

function urlOpcional(valor: string, dominio: RegExp, nombre: string) {
  const v = valor.trim();
  if (!v) return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new Error(`El link de ${nombre} no es una dirección válida.`);
  }
  if (u.protocol !== "https:" || !dominio.test(u.hostname)) throw new Error(`El link de ${nombre} tiene que ser de ${nombre}.`);
  return u.toString();
}

export async function guardarVinculo(d: DatosVinculo) {
  await requireAdmin();
  const texto = (s: string, campo: string) => {
    const t = String(s ?? "").trim();
    if (!t) throw new Error(`Falta ${campo}.`);
    return t;
  };
  const datos = {
    skuInterno: String(d.skuInterno ?? "").trim().toUpperCase() || null,
    segmento: texto(d.segmento, "el segmento"),
    marca: texto(d.marca, "la marca"),
    producto: texto(d.producto, "el producto"),
    presentacion: texto(d.presentacion, "la presentación"),
    urlPuppis: urlOpcional(d.urlPuppis, /(^|\.)puppis\.com\.ar$/, "Puppis"),
    urlMisPichos: urlOpcional(d.urlMisPichos, /(^|\.)mispichos\.com$/, "Mis Pichos"),
    urlMercadoLibre: urlOpcional(d.urlMercadoLibre, /(^|\.)mercadolibre\.com\.ar$|(^|\.)mejorescompras\.com\.ar$/, "Mercado Libre"),
    activo: !!d.activo,
  };
  if (datos.urlPuppis && !new URL(datos.urlPuppis).searchParams.get("skuId")) {
    throw new Error("El link de Puppis tiene que llevar ?skuId= con la presentación (ej.: …/p?skuId=12345).");
  }
  if (datos.urlMisPichos && !new URL(datos.urlMisPichos).searchParams.get("talle")) {
    throw new Error("El link de Mis Pichos tiene que llevar ?talle= con el tamaño (ej.: …-22?talle=399).");
  }
  if (datos.urlMercadoLibre && !/MLA\d{5,}/i.test(datos.urlMercadoLibre)) {
    throw new Error("El link de Mercado Libre tiene que ser de una publicación de catálogo (…/p/MLA…).");
  }

  if (d.id) await prisma.vinculoPrecioMercado.update({ where: { id: d.id }, data: datos });
  else await prisma.vinculoPrecioMercado.create({ data: datos });
  revalidatePath("/scrapper/genera-informe/vinculos");
}

export async function eliminarVinculo(id: number) {
  await requireAdmin();
  await prisma.vinculoPrecioMercado.delete({ where: { id } });
  revalidatePath("/scrapper/genera-informe/vinculos");
}
