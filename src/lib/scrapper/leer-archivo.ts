// Convierte el archivo subido (PDF, CSV o Excel) en la tabla de la alerta.
// Corre en el navegador: el archivo no se sube al servidor.

import { extraerAlertaDeFilas, extraerAlertaDeLineas, type ResultadoAlerta } from "./alerta-precios";

type ItemTexto = { str: string; x: number; y: number };

// Arma las líneas de cada página agrupando los textos que están a la misma altura.
export async function lineasDePdf(datos: Uint8Array): Promise<string[]> {
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(datos);
  const lineas: string[] = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    const pagina = await pdf.getPage(p);
    const contenido = await pagina.getTextContent();
    const items: ItemTexto[] = [];
    for (const it of contenido.items) {
      if (!("str" in it) || !it.str.trim()) continue;
      items.push({ str: it.str, x: it.transform[4], y: it.transform[5] });
    }
    // De arriba hacia abajo; misma línea si la altura difiere en menos de 2 puntos.
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const grupos: ItemTexto[][] = [];
    for (const it of items) {
      const ultimo = grupos[grupos.length - 1];
      if (ultimo && Math.abs(ultimo[0].y - it.y) < 2) ultimo.push(it);
      else grupos.push([it]);
    }
    for (const g of grupos) {
      lineas.push(g.sort((a, b) => a.x - b.x).map((i) => i.str.trim()).join(" "));
    }
  }
  return lineas;
}

export async function filasDePlanilla(datos: ArrayBuffer, esCsv: boolean): Promise<unknown[][]> {
  const XLSX = await import("xlsx");
  const libro = esCsv
    ? XLSX.read(new TextDecoder("utf-8").decode(datos), { type: "string", raw: true })
    : XLSX.read(datos, { type: "array" });
  // Junta las hojas una debajo de la otra (la alerta puede estar en cualquiera).
  return libro.SheetNames.flatMap((nombre) => [
    ...XLSX.utils.sheet_to_json<unknown[]>(libro.Sheets[nombre], { header: 1, defval: "", raw: true }),
    [],
  ]);
}

export const EXTENSIONES_ACEPTADAS = ".pdf,.csv,.xls,.xlsx";

export async function leerAlertaDeArchivo(archivo: File): Promise<ResultadoAlerta> {
  const ext = archivo.name.split(".").pop()?.toLowerCase();
  const datos = await archivo.arrayBuffer();
  if (ext === "pdf") return extraerAlertaDeLineas(await lineasDePdf(new Uint8Array(datos)));
  if (ext === "csv" || ext === "xls" || ext === "xlsx") {
    return extraerAlertaDeFilas(await filasDePlanilla(datos, ext === "csv"));
  }
  throw new Error("Formato no soportado: subí un archivo .pdf, .csv, .xls o .xlsx.");
}
