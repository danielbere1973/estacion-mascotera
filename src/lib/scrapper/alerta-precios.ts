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
  "Google",
  "Más barato en",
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
  // Columnas que agregan los informes con Google Shopping (dic. 2026); null en los anteriores.
  google: number | null;
  masBaratoEn: string | null; // ej. "Mis Pichos" o "Google · Marketcan"
  arribaDelMejor: number | null; // en %, ej. 32.8
};

// tituloEncontrado: estaba la sección de la alerta aunque no se haya podido leer ninguna fila
// (sirve para avisar que cambió el formato en vez de "no encontré la tabla").
export type ResultadoAlerta = { filas: FilaAlerta[]; descripcion: string | null; tituloEncontrado?: boolean };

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

// "Mis Pichos" → "Mis Pichos" · "—", vacío o sin columna → null.
export function parsearTexto(v: unknown): string | null {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  return !s || /^[—–-]+$/.test(s) ? null : s;
}

// ---------- PDF: líneas de texto ----------

const PRECIO = String.raw`(\$\s?[\d.]+(?:,\d+)?|[—–])`;
const PRESENTACION = String.raw`(\d+(?:,\d+)?\s*x\s*\d+(?:,\d+)?\s*(?:kg|g|ml|l|L|u)|\d+(?:,\d+)?\s*(?:kg|g|ml|l|L|u|cc))`;
const PORCENTAJE = String.raw`([+-]?\d+(?:,\d+)?\s?%)`;
// Columnas que trae cada informe según su encabezado.
type FormatoPdf = { conSku: boolean; conGoogle: boolean; conMasBarato: boolean };

// Una fila de la tabla. Los grupos que no trae el formato quedan vacíos (undefined), así
// siempre son: sku, producto, presentación, tu precio, Puppis, ML, Mis Pichos, Google,
// más barato en, arriba del mejor.
//  · Con SKU al principio (desde dic. 2026): "AA92 Vital Can ..." o "— Vital Can ...".
//  · Con Google y "Más barato en": "... $ 33.173 — Mis Pichos +32,8%".
function filaPdf({ conSku, conGoogle, conMasBarato }: FormatoPdf): RegExp {
  return new RegExp(
    "^" +
      (conSku ? String.raw`([A-Za-z0-9][A-Za-z0-9._/-]*|[—–])\s+` : "()") +
      String.raw`(.+?)\s+${PRESENTACION}\s+${PRECIO}\s+${PRECIO}\s+${PRECIO}\s+${PRECIO}` +
      (conGoogle ? String.raw`\s+${PRECIO}` : "()") +
      (conMasBarato ? String.raw`\s+(.+?)` : "()") +
      String.raw`\s+${PORCENTAJE}$`
  );
}

function formatoDeEncabezado(norm: string): FormatoPdf {
  return {
    conSku: norm.startsWith("sku"),
    conGoogle: norm.includes("google"),
    conMasBarato: norm.includes("mas barato en"),
  };
}

// Recorre las líneas del informe desde el título de la alerta hasta la próxima sección
// (la primera línea que ya no es encabezado, fila de la tabla ni pie de página).
export function extraerAlertaDeLineas(lineas: string[]): ResultadoAlerta {
  const inicio = lineas.findIndex((l) => normalizar(l).startsWith(TITULO_NORM));
  if (inicio === -1) return { filas: [], descripcion: null };

  const filas: FilaAlerta[] = [];
  const descripcion: string[] = [];
  let enTabla = false;
  let regex = filaPdf({ conSku: false, conGoogle: false, conMasBarato: false });

  const resto = lineas
    .slice(inicio + 1)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const esEncabezado = (norm: string) => norm.startsWith("producto present") || norm.startsWith("sku producto present");
  const esPie = (norm: string) => /pagina \d+\s*$/.test(norm);

  for (let n = 0; n < resto.length; n++) {
    const texto = resto[n];
    const norm = normalizar(texto);

    // Encabezado de la tabla (se repite en cada página); dice qué columnas trae.
    if (esEncabezado(norm)) {
      enTabla = true;
      regex = filaPdf(formatoDeEncabezado(norm));
      continue;
    }
    // Encabezado y pie de página del informe.
    if (esPie(norm)) continue;

    const m = texto.match(regex);
    if (m) {
      enTabla = true;
      const c = m.slice(1);
      filas.push({
        sku: parsearSku(c[0]),
        producto: c[1]!.trim(),
        presentacion: c[2]!.trim(),
        tuPrecio: parsearPrecio(c[3]),
        puppis: parsearPrecio(c[4]),
        mercadoLibre: parsearPrecio(c[5]),
        misPichos: parsearPrecio(c[6]),
        google: parsearPrecio(c[7]),
        masBaratoEn: parsearTexto(c[8]),
        arribaDelMejor: parsearPorcentaje(c[9]),
      });
      continue;
    }

    if (!enTabla) {
      descripcion.push(texto);
      continue;
    }
    // Nombre largo que el PDF partió en dos renglones ("Royal Canin Vet Gato Weight Control"
    // + "Neutered"): renglón corto, sin precios, y después sigue la tabla. Va al producto anterior.
    const siguiente = n + 1 < resto.length ? resto[n + 1] : null;
    const sigueLaTabla =
      siguiente !== null &&
      (regex.test(siguiente) || esEncabezado(normalizar(siguiente)) || esPie(normalizar(siguiente)));
    if (filas.length && texto.length <= 40 && !/[$%]/.test(texto) && sigueLaTabla) {
      const ultima = filas[filas.length - 1];
      ultima.producto = `${ultima.producto} ${texto}`;
      continue;
    }
    // Ya había filas y aparece otra cosa: terminó la sección.
    if (filas.length) break;
  }

  return { filas, descripcion: descripcion.join(" ") || null, tituloEncontrado: true };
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
  google: ["google"],
  masBaratoEn: ["mas barato en"],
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
  if (!idx) return { filas: [], descripcion: null, tituloEncontrado: tituloIdx !== -1 };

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
      google: parsearPrecio(celda(f, "google")),
      masBaratoEn: parsearTexto(celda(f, "masBaratoEn")),
      arribaDelMejor: parsearPorcentaje(celda(f, "arribaDelMejor")),
    });
  }
  return { filas: resultado, descripcion: descripcion.join(" ") || null, tituloEncontrado: true };
}
