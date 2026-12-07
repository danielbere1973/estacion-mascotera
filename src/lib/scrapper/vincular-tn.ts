// Propone qué variante de Tiendanube corresponde a cada fila del informe de precios.
// El informe trae nombre comercial + presentación ("Royal Canin Kitten", "7,5 kg") y la
// tienda el nombre de la publicación + valores de la variante ("Royal Canin Kitten - Gato",
// ["7,5 kg"]). Se puntúa por palabras en común, presentación y precio igual a "Tu precio".

export type VarianteParaVincular = {
  productId: number;
  variantId: number;
  sku: string | null;
  nombre: string; // nombre de la publicación + valores de la variante
  precio: number | null;
  precioPromocional: number | null;
};

// Precio que ve el cliente en la tienda: el promocional si la variante está en oferta.
export const precioVisible = (v: VarianteParaVincular) => v.precioPromocional ?? v.precio;

export type Propuesta = { variante: VarianteParaVincular; puntaje: number } | null;

const normalizar = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/(\d),(\d)/g, "$1.$2") // 7,5 → 7.5
    .replace(/(\d)\s+(kg|g|gr|l|lt|ml|u|cc)\b/g, "$1$2") // 7.5 kg → 7.5kg
    .replace(/\bgr\b/g, "g")
    .replace(/\bpro\s*plan\b/g, "proplan"); // "Pro Plan" (informe) = "Proplan" (tienda)

const palabras = (s: string) =>
  new Set(
    normalizar(s)
      .split(/[^a-z0-9.+]+/)
      .filter((p) => p.length > 1 || /\d/.test(p))
  );

// Presentación en un formato comparable: "7,5 kg" → "7.5kg", "12 x 85 g" → "12x85g".
export const clavePresentacion = (s: string) => normalizar(s).replace(/\s+/g, "");

export function puntuar(producto: string, presentacion: string, tuPrecio: number | null, v: VarianteParaVincular) {
  const pres = clavePresentacion(presentacion);
  const nombreTn = normalizar(v.nombre).replace(/\s+/g, "");
  // Sin la presentación o la marca (primera palabra del informe) no es candidata.
  if (!nombreTn.includes(pres)) return 0;
  const marca = normalizar(producto).split(/\s+/)[0];
  if (marca && !nombreTn.includes(marca)) return 0;

  const buscadas = palabras(producto);
  const enTn = palabras(v.nombre);
  let comunes = 0;
  for (const p of buscadas) if (enTn.has(p)) comunes++;
  const cobertura = buscadas.size ? comunes / buscadas.size : 0;
  // Palabras de la publicación que no están en el informe (ej. "Senior" vs "Adulto") restan un poco.
  const sobrantes = [...enTn].filter((p) => !buscadas.has(p) && !/\d/.test(p)).length;

  let puntaje = cobertura * 100 - sobrantes * 2;
  if (tuPrecio !== null && precioVisible(v) === tuPrecio) puntaje += 25;
  return Math.max(0, Math.round(puntaje));
}

// Puntaje mínimo para proponer una variante sin que nadie la elija a mano.
export const PUNTAJE_MINIMO = 60;

export function proponerVariante(
  producto: string,
  presentacion: string,
  tuPrecio: number | null,
  variantes: VarianteParaVincular[]
): Propuesta {
  let mejor: Propuesta = null;
  for (const v of variantes) {
    const puntaje = puntuar(producto, presentacion, tuPrecio, v);
    if (puntaje > (mejor?.puntaje ?? 0)) mejor = { variante: v, puntaje };
  }
  return mejor && mejor.puntaje >= PUNTAJE_MINIMO ? mejor : null;
}

export type Vinculo = {
  variante: VarianteParaVincular | null;
  metodo: "sku" | "nombre" | null;
  aviso: string | null; // algo para revisar antes de publicar
};

// Vincula una fila del informe con una variante de la tienda. Con SKU la vinculación es
// exacta (y si el SKU falta o está repetido en la tienda no se propone nada); sin SKU se
// busca por nombre, presentación y precio.
export function vincularFila(
  fila: { sku: string | null; producto: string; presentacion: string; tuPrecio: number | null },
  variantes: VarianteParaVincular[]
): Vinculo {
  if (fila.sku) {
    const sku = fila.sku.toUpperCase();
    const conSku = variantes.filter((v) => v.sku?.toUpperCase() === sku);
    if (conSku.length === 0) return { variante: null, metodo: null, aviso: `El SKU ${fila.sku} no está en Tiendanube.` };
    if (conSku.length > 1) {
      return { variante: null, metodo: null, aviso: `El SKU ${fila.sku} está en ${conSku.length} variantes de Tiendanube: elegí cuál.` };
    }
    const v = conSku[0];
    const pres = clavePresentacion(fila.presentacion);
    const aviso = pres && !clavePresentacion(v.nombre).includes(pres)
      ? `La presentación del informe (${fila.presentacion}) no figura en el nombre de la tienda.`
      : null;
    return { variante: v, metodo: "sku", aviso };
  }
  const p = proponerVariante(fila.producto, fila.presentacion, fila.tuPrecio, variantes);
  return p
    ? { variante: p.variante, metodo: "nombre", aviso: "Sin SKU en el informe: vinculado por nombre, revisalo." }
    : { variante: null, metodo: null, aviso: "Sin SKU en el informe y no encontré el producto por nombre." };
}

// Candidatas ordenadas para elegir a mano (las de la misma presentación primero).
export function candidatas(producto: string, presentacion: string, tuPrecio: number | null, variantes: VarianteParaVincular[]) {
  return variantes
    .map((v) => ({ v, puntaje: puntuar(producto, presentacion, tuPrecio, v) }))
    .sort((a, b) => b.puntaje - a.puntaje || a.v.nombre.localeCompare(b.v.nombre, "es"))
    .map((c) => c.v);
}
