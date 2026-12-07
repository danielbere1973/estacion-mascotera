// Extrae la tabla "Alerta: productos más caros que el mercado" del informe de precios
// (Estación vs. el mercado). El informe puede venir como PDF, CSV o Excel: cada formato
// se convierte primero en líneas de texto (PDF) o filas de celdas (CSV/Excel).

export const TITULO_ALERTA = "Alerta: productos más caros que el mercado";

export const COLUMNAS_ALERTA = [
  "SKU",
  "Producto",
  "Present.",
  "Tu precio",
  "Puppis",
  "Mercado Libre",
  "Mis Pichos",
  "Arriba del mejor",
] as const;

export type FilaAlerta = {
  // SKU de la variante en Tiendanube (= skuInterno). null si el informe no lo trae.
  sku: string | null;
  producto: string;
  presentacion: string;
  tuPrecio: number | null;
  puppis: number | null;
  mercadoLibre: number | null;
  misPichos: number | null;
  arribaDelMejor: number | null; // en %, ej. 32.8
};

export type ResultadoAlerta = { filas: FilaAlerta[]; descripcion: string | null };

const normalizar = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

const TITULO_NORM = normalizar(TITULO_ALERTA);

// "$ 44.070" → 44070 · "—" o vacío → null. Acepta también números ya parseados (Excel).
export function parsearPrecio(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = String(v ?? "").trim();
  if (!s || /^[—–-]+$/.test(s)) return null;
  const limpio = s.replace(/[$\s]/g, "").replace(/\./g, "").replace(",", ".");
  const n = Number(limpio);
  return Number.isFinite(n) ? n : null;
}

// "+32,8%" → 32.8. En Excel puede venir como 0.328 (formato porcentaje) o 32.8.
export function parsearPorcentaje(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? (Math.abs(v) < 1 ? v * 100 : v) : null;
  const s = String(v ?? "").trim();
  if (!s || /^[—–-]+$/.test(s)) return null;
  const n = Number(s.replace(/[%\s+]/g, "").replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

// "ab55" → "AB55" · "—" o vacío → null.
export function parsearSku(v: unknown): string | null {
  const s = String(v ?? "").trim();
  return !s || /^[—–-]+$/.test(s) ? null : s.toUpperCase();
}

// ---------- PDF: líneas de texto ----------

const PRECIO = String.raw`(\$\s?[\d.]+(?:,\d+)?|[—–])`;
const PRESENTACION = String.raw`(\d+(?:,\d+)?\s*x\s*\d+(?:,\d+)?\s*(?:kg|g|ml|l|L|u)|\d+(?:,\d+)?\s*(?:kg|g|ml|l|L|u|cc))`;
const RESTO_FILA = String.raw`(.+?)\s+${PRESENTACION}\s+${PRECIO}\s+${PRECIO}\s+${PRECIO}\s+${PRECIO}\s+([+-]?\d+(?:,\d+)?\s?%)$`;
const FILA_PDF = new RegExp(`^${RESTO_FILA}`);
// Con columna SKU al principio (informes desde dic. 2026): "AA92 Vital Can ..." o "— Vital Can ...".
const FILA_PDF_CON_SKU = new RegExp(String.raw`^([A-Za-z0-9][A-Za-z0-9._/-]*|[—–])\s+${RESTO_FILA}`);

// Recorre las líneas del informe desde el título de la alerta hasta la próxima sección
// (la primera línea que ya no es encabezado, fila de la tabla ni pie de página).
export function extraerAlertaDeLineas(lineas: string[]): ResultadoAlerta {
  const inicio = lineas.findIndex((l) => normalizar(l).startsWith(TITULO_NORM));
  if (inicio === -1) return { filas: [], descripcion: null };

  const filas: FilaAlerta[] = [];
  const descripcion: string[] = [];
  let enTabla = false;
  let conSku = false;

  for (const linea of lineas.slice(inicio + 1)) {
    const texto = linea.replace(/\s+/g, " ").trim();
    if (!texto) continue;
    const norm = normalizar(texto);

    // Encabezado de la tabla (se repite en cada página); dice si trae la columna SKU.
    if (norm.startsWith("producto present") || norm.startsWith("sku producto present")) {
      enTabla = true;
      conSku = norm.startsWith("sku");
      continue;
    }
    // Encabezado y pie de página del informe.
    if (/pagina \d+\s*$/.test(norm)) continue;

    const m = conSku ? texto.match(FILA_PDF_CON_SKU) : texto.match(FILA_PDF);
    if (m) {
      enTabla = true;
      const c = conSku ? m.slice(1) : [null, ...m.slice(1)];
      filas.push({
        sku: parsearSku(c[0]),
        producto: c[1]!.trim(),
        presentacion: c[2]!.trim(),
        tuPrecio: parsearPrecio(c[3]),
        puppis: parsearPrecio(c[4]),
        mercadoLibre: parsearPrecio(c[5]),
        misPichos: parsearPrecio(c[6]),
        arribaDelMejor: parsearPorcentaje(c[7]),
      });
      continue;
    }

    if (!enTabla) {
      descripcion.push(texto);
      continue;
    }
    // Ya había filas y aparece otra cosa: terminó la sección.
    if (filas.length) break;
  }

  return { filas, descripcion: descripcion.join(" ") || null };
}

// ---------- CSV / Excel: filas de celdas ----------

const CLAVES: Record<keyof FilaAlerta, string[]> = {
  sku: ["sku"],
  producto: ["producto"],
  presentacion: ["present.", "present", "presentacion"],
  tuPrecio: ["tu precio"],
  puppis: ["puppis"],
  mercadoLibre: ["mercado libre", "merc. libre", "ml"],
  misPichos: ["mis pichos"],
  arribaDelMejor: ["arriba del mejor"],
};

function indicesEncabezado(fila: unknown[]): Partial<Record<keyof FilaAlerta, number>> | null {
  const celdas = fila.map((c) => normalizar(String(c ?? "")));
  const idx: Partial<Record<keyof FilaAlerta, number>> = {};
  for (const [campo, nombres] of Object.entries(CLAVES) as [keyof FilaAlerta, string[]][]) {
    const i = celdas.findIndex((c) => nombres.includes(c));
    if (i !== -1) idx[campo] = i;
  }
  // Tiene que tener al menos producto, tu precio y "arriba del mejor".
  return idx.producto !== undefined && idx.tuPrecio !== undefined && idx.arribaDelMejor !== undefined ? idx : null;
}

// Si la planilla tiene el título de la sección, arranca ahí; si no, busca el primer
// encabezado con las columnas de la alerta. Lee hasta una fila vacía o la próxima sección.
export function extraerAlertaDeFilas(filas: unknown[][]): ResultadoAlerta {
  const vacia = (f: unknown[]) => f.every((c) => String(c ?? "").trim() === "");
  const tituloIdx = filas.findIndex((f) => f.some((c) => normalizar(String(c ?? "")).startsWith(TITULO_NORM)));
  let i = tituloIdx === -1 ? 0 : tituloIdx + 1;

  const descripcion: string[] = [];
  let idx: ReturnType<typeof indicesEncabezado> = null;
  for (; i < filas.length; i++) {
    idx = indicesEncabezado(filas[i]);
    if (idx) break;
    if (tituloIdx !== -1 && !vacia(filas[i])) descripcion.push(filas[i].map((c) => String(c ?? "")).join(" ").trim());
  }
  if (!idx) return { filas: [], descripcion: null };

  const resultado: FilaAlerta[] = [];
  const celda = (f: unknown[], campo: keyof FilaAlerta) => (idx![campo] === undefined ? null : f[idx![campo]!]);
  for (i = i + 1; i < filas.length; i++) {
    const f = filas[i];
    if (vacia(f)) {
      if (resultado.length) break;
      continue;
    }
    if (indicesEncabezado(f)) continue; // encabezado repetido
    const producto = String(celda(f, "producto") ?? "").trim();
    const tuPrecio = parsearPrecio(celda(f, "tuPrecio"));
    if (!producto || tuPrecio === null) break; // otra sección
    resultado.push({
      sku: parsearSku(celda(f, "sku")),
      producto,
      presentacion: String(celda(f, "presentacion") ?? "").trim(),
      tuPrecio,
      puppis: parsearPrecio(celda(f, "puppis")),
      mercadoLibre: parsearPrecio(celda(f, "mercadoLibre")),
      misPichos: parsearPrecio(celda(f, "misPichos")),
      arribaDelMejor: parsearPorcentaje(celda(f, "arribaDelMejor")),
    });
  }
  return { filas: resultado, descripcion: descripcion.join(" ") || null };
}
