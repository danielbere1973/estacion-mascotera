import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verificarTokenSyncHym } from "@/lib/hym-callback";
import { calcularCambiosHym, aplicarCambioHym, generarExcelActualizadoHym, buscarProductosHuerfanosHym } from "@/lib/hym-precios";
import { importarCostosMayoristaCore, type PosibleCodigoReasignado } from "@/lib/importar-costos-mayorista";
import { sendTelegramMessage } from "@/lib/telegram";

const PROVEEDOR_HYM = 5;

export const maxDuration = 300;

// Endpoint invocado por el servicio local (server.py, en la PC de Daniel) después
// de que el scraper HYM termina y valida que productos.csv quedó completo. A
// diferencia del flujo manual de la pantalla mayoristas-hym (donde Daniel revisa
// la tabla y confirma), acá se aplican TODOS los cambios calculados sin revisión
// humana previa — es una decisión explícita para la automatización.
export async function POST(req: NextRequest) {
  const token = req.headers.get("x-hym-sync-token");
  if (!verificarTokenSyncHym(token)) {
    return NextResponse.json({ error: "Token inválido" }, { status: 401 });
  }

  const body = (await req.json()) as { csvBase64?: string; hymExcelBase64?: string };
  if (!body.csvBase64 || !body.hymExcelBase64) {
    return NextResponse.json({ error: "Faltan csvBase64 o hymExcelBase64" }, { status: 400 });
  }

  const config = await prisma.tiendanubeConfig.findFirst();
  if (!config) {
    return NextResponse.json({ error: "No hay tienda de Tiendanube autorizada." }, { status: 500 });
  }

  const csvBuffer = Buffer.from(body.csvBase64, "base64");
  const hymBuffer = Buffer.from(body.hymExcelBase64, "base64");

  // Importa el mismo productos.csv a Inventario (costos, altas/bajas en
  // HistorialStockMayorista) — es el mismo proceso que la carga manual de
  // "arrastrar archivo" en /inventario, para no depender de que alguien lo
  // suba a mano después de cada corrida del scraper.
  let importacionCostos: {
    total: number;
    actualizados: number;
    nuevos: number;
    sinPrecio: number;
    posiblesReasignaciones: PosibleCodigoReasignado[];
  } | null = null;
  try {
    importacionCostos = await importarCostosMayoristaCore(csvBuffer, "productos.csv", PROVEEDOR_HYM);
  } catch (error) {
    const detalle = error instanceof Error ? error.message : String(error);
    await sendTelegramMessage(`⚠️ Sync HYM automático: falló la importación de costos a Inventario.\n${detalle}`);
  }

  let resultado;
  try {
    resultado = await calcularCambiosHym(config.storeId, config.accessToken, csvBuffer, hymBuffer);
  } catch (error) {
    const detalle = error instanceof Error ? error.message : String(error);
    await sendTelegramMessage(`❌ Sync HYM automático: falló el cálculo de cambios.\n${detalle}`);
    return NextResponse.json({ error: detalle }, { status: 500 });
  }

  const aAplicar = resultado.cambios.filter((f) => !f.sinCambioReal);
  const exitosos: string[] = [];
  const errores: { sku: string; status: number; detalle: string }[] = [];

  for (let i = 0; i < aAplicar.length; i++) {
    const fila = aAplicar[i];
    const res = await aplicarCambioHym(config.storeId, config.accessToken, fila);
    if (res.ok) {
      exitosos.push(fila.skuHym);
    } else {
      errores.push({ sku: fila.skuHym, status: res.status, detalle: res.detalle });
    }
    if (i < aAplicar.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, 550));
    }
  }

  let excelActualizadoBase64: string | null = null;
  try {
    const historialConCodigo = await prisma.historialStockMayorista.findMany({
      where: { codigoHym: { not: null }, producto: { isNot: null } },
      select: { codigoHym: true, nombre: true, tamanios: true, producto: { select: { skuInterno: true } } },
    });
    const mapeoDb = historialConCodigo
      .filter((h) => h.producto)
      .map((h) => ({
        codigoHym: h.codigoHym!.toLowerCase().trim(),
        skuInterno: h.producto!.skuInterno,
        nombre: h.nombre,
        tamanios: h.tamanios,
      }));

    const excelBuffer = await generarExcelActualizadoHym(config.storeId, config.accessToken, csvBuffer, hymBuffer, mapeoDb);
    excelActualizadoBase64 = excelBuffer.toString("base64");
  } catch (error) {
    const detalle = error instanceof Error ? error.message : String(error);
    await sendTelegramMessage(`⚠️ Sync HYM automático: se aplicaron los cambios en Tiendanube pero falló la generación del Excel actualizado.\n${detalle}`);
  }

  const partes = [
    "🔄 Sync HYM automático - Resultados:",
    importacionCostos
      ? `- Inventario: ${importacionCostos.actualizados} costos actualizados, ${importacionCostos.nuevos} productos nuevos (de ${importacionCostos.total} filas del CSV)`
      : `- ⚠️ No se pudo importar el CSV a Inventario, revisar manualmente.`,
    ...(importacionCostos && importacionCostos.sinPrecio > 0
      ? [`- ⚠️ ${importacionCostos.sinPrecio} producto(s) sin precio usable en el CSV (columna vacía): NO se tocó su costo/precio, revisar manualmente.`]
      : []),
    `- ${exitosos.length} cambios aplicados en Tiendanube (actualizaciones que impactaron en la Tienda)`,
    `- ${resultado.resumen.sinSkuInterno} sin SKU interno (estan en CSV de HyM pero no en el Excel)`,
    `- ${resultado.resumen.sinVarianteTN} sin variantes en TiendaNube (estan en CSV y en Excel pero faltan en TiendaNube)`,
    `- Se encuentran excluidos del scrapper: ${resultado.resumen.excluidosScrapper ?? 0} productos (no se les cambia el precio en TiendaNube)`,
  ];
  if (errores.length > 0) {
    partes.push(`- ${errores.length} errores al aplicar: ${errores.map((e) => `${e.sku} (${e.status})`).join(", ")}`);
  }
  if (!excelActualizadoBase64) {
    partes.push(`- ⚠️ No se pudo generar el Excel de mapeo actualizado, revisar manualmente.`);
  }
  if (importacionCostos && importacionCostos.posiblesReasignaciones.length > 0) {
    partes.push(
      `- 🔎 ${importacionCostos.posiblesReasignaciones.length} posible(s) código(s) reasignado(s) por HYM (mismo nombre y peso, código nuevo sin vincular todavía):`
    );
    for (const r of importacionCostos.posiblesReasignaciones) {
      partes.push(
        `   · ${r.nombre} (${r.tamanios ?? "sin tamaño"}): código viejo ${r.codigoViejoCandidato ?? r.skuViejoCandidato} (${r.productoExistente.skuInterno}) → código nuevo ${r.codigoNuevo ?? r.sku}. Revisar en Inventario/mayoristas-hym.`
      );
    }
  }

  // Solo informativo: puede ser que HYM lo haya dado de baja, o que lo tengamos
  // también de otro proveedor. No se toca precio/stock, es para que alguien lo revise.
  try {
    const huerfanos = await buscarProductosHuerfanosHym(config.storeId, config.accessToken, csvBuffer);
    if (huerfanos.length > 0) {
      partes.push(`- 👀 ${huerfanos.length} producto(s) con tag HM que ya no aparecen en el CSV de HYM de hoy (puede que HYM los haya dado de baja, o que los tengamos también de otro proveedor):`);
      for (const h of huerfanos) {
        partes.push(`   · ${h.skuInterno} - ${h.nombreTN}`);
      }
    }
  } catch (error) {
    const detalle = error instanceof Error ? error.message : String(error);
    partes.push(`- ⚠️ No se pudo chequear productos huérfanos de HYM: ${detalle}`);
  }

  await sendTelegramMessage(partes.join("\n"));

  await prisma.sincronizacionHym.create({
    data: {
      origen: "automatico",
      exitosos: exitosos.length,
      erroresCount: errores.length,
      totalFilasCsv: resultado.resumen.totalFilasCsv,
      resumenJson: resultado.resumen,
      cambiosJson: aAplicar,
      erroresJson: errores,
      sinResolverJson: resultado.sinResolver,
      excelActualizado: excelActualizadoBase64 !== null,
    },
  });

  return NextResponse.json({
    ok: true,
    exitosos: exitosos.length,
    errores,
    resumen: resultado.resumen,
    excelActualizadoBase64,
  });
}
