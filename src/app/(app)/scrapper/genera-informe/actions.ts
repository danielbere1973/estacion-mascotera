"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/permissions";
import { traerVariantesConPrecioTiendanube } from "@/lib/tiendanube";
import { precioVisible } from "@/lib/scrapper/vincular-tn";
import { tokenMercadoLibre } from "@/lib/mercadolibre";
import { leerMercadoLibre, leerMisPichos, leerPuppis, type LecturaPrecio } from "@/lib/precios-mercado/leer";
import type { EstadoPrecioEm, FilaInformeGuardada, FilaLeida, Sitio } from "@/lib/precios-mercado/calculo";

// Lo que se muestra en el log de informes generados.
export type ResumenLog = { leidos: number; comparados: number; barato: number; linea: number; caro: number; alertas: number };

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

// Paso 3: los precios del informe anterior (para las alertas de aumentos).
export async function informeAnterior(): Promise<{ fecha: string; filas: FilaInformeGuardada[] } | null> {
  await requireAdmin();
  const anterior = await prisma.informePreciosMercado.findFirst({ orderBy: { fecha: "desc" } });
  return anterior ? { fecha: anterior.fecha.toISOString(), filas: anterior.filasJson as FilaInformeGuardada[] } : null;
}

// Paso 4: guarda los precios de este informe y su resumen para el log.
export async function guardarInforme(filas: FilaInformeGuardada[], resumen: ResumenLog) {
  const session = await requireAdmin();
  const n = (x: unknown) => (Number.isFinite(Number(x)) ? Math.max(0, Math.round(Number(x))) : 0);
  await prisma.informePreciosMercado.create({
    data: {
      usuarioId: Number(session.user.id),
      filasJson: filas.map((f) => ({ vinculoId: f.vinculoId, sku: f.sku, precioEm: f.precioEm })),
      resumenJson: {
        leidos: n(resumen.leidos),
        comparados: n(resumen.comparados),
        barato: n(resumen.barato),
        linea: n(resumen.linea),
        caro: n(resumen.caro),
        alertas: n(resumen.alertas),
      },
    },
  });
  revalidatePath("/scrapper/genera-informe");
}
