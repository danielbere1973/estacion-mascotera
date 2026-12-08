// Lectura de precios de la competencia para Scrapper › Genera Informe. Corre en el servidor.
// - Puppis (VTEX): API pública de catálogo; el link lleva ?skuId= con la presentación.
// - Mis Pichos: la ficha trae los datos de la página (turbo-stream de React Router) con todos
//   los talles; el link lleva ?talle= con el id del talle.
// - Mercado Libre: API oficial (producto de catálogo), con la autorización de src/lib/mercadolibre.ts.

import { idCatalogoMercadoLibre, precioCatalogoMercadoLibre } from "@/lib/mercadolibre";

// Se identifica como lo que es: el sistema interno de la tienda.
const UA = "EstacionMascotera-Informe/1.0 (+https://sistema-em.vercel.app)";

export type LecturaPrecio = { precio: number | null; error: string | null };

const sinPrecio = (error: string): LecturaPrecio => ({ precio: null, error });
// Sin stock en el competidor: no cuenta para la comparación, pero el link está bien (no es alerta).
const SIN_STOCK: LecturaPrecio = { precio: null, error: null };

async function traer(url: string, json: boolean): Promise<Response> {
  let ultimo: unknown = null;
  for (let intento = 1; intento <= 2; intento++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: json ? "application/json" : "text/html", "Accept-Language": "es-AR,es;q=0.9" },
        redirect: "follow",
        cache: "no-store",
        signal: AbortSignal.timeout(20000),
      });
      if (res.ok || res.status === 404 || intento === 2) return res;
    } catch (e) {
      ultimo = e;
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
  throw ultimo instanceof Error ? ultimo : new Error("No respondió");
}

export async function leerPuppis(url: string): Promise<LecturaPrecio> {
  try {
    const u = new URL(url);
    const linkText = u.pathname.replace(/^\/|\/p\/?$/g, "");
    const skuId = u.searchParams.get("skuId");
    if (!linkText || !skuId) return sinPrecio("El link de Puppis tiene que terminar en /p?skuId=…");
    const res = await traer(`https://www.puppis.com.ar/api/catalog_system/pub/products/search/${linkText}/p`, true);
    if (!res.ok) return sinPrecio(`Puppis respondió ${res.status}`);
    const prods = (await res.json()) as {
      items?: { itemId: string; sellers?: { commertialOffer?: { Price?: number; AvailableQuantity?: number } }[] }[];
    }[];
    const item = prods[0]?.items?.find((i) => i.itemId === skuId);
    if (!item) return sinPrecio("Puppis ya no tiene esa presentación");
    const oferta = item.sellers?.[0]?.commertialOffer;
    if (!oferta?.Price || !oferta.AvailableQuantity) return SIN_STOCK;
    return { precio: Math.round(oferta.Price), error: null };
  } catch (e) {
    return sinPrecio(`Puppis: ${e instanceof Error ? e.message : "error"}`);
  }
}

// Decodifica el turbo-stream que React Router deja en la página (window.__reactRouterContext).
export function decodificarTurboStream(html: string): unknown {
  let texto = "";
  for (const m of html.matchAll(/streamController\.enqueue\(("(?:[^"\\]|\\.)*")\)/g)) texto += JSON.parse(m[1]) as string;
  const linea = texto.split("\n").find((l) => l.startsWith("["));
  if (!linea) return null;
  const arr = JSON.parse(linea) as unknown[];
  const cache = new Map<number, unknown>();
  const valor = (i: number): unknown => {
    if (i < 0) return i === -7 ? null : undefined;
    if (cache.has(i)) return cache.get(i);
    const v = arr[i];
    if (Array.isArray(v)) {
      const out: unknown[] = [];
      cache.set(i, out);
      for (const x of v) out.push(typeof x === "number" ? valor(x) : x);
      return out;
    }
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      cache.set(i, out);
      for (const [k, x] of Object.entries(v)) out[String(arr[Number(k.slice(1))])] = typeof x === "number" ? valor(x) : x;
      return out;
    }
    return v;
  };
  return valor(0);
}

type TalleMisPichos = { id: string; label: string; bestCents?: number; discontinued?: boolean };

export async function leerMisPichos(url: string): Promise<LecturaPrecio> {
  try {
    const u = new URL(url);
    const talle = u.searchParams.get("talle");
    if (!talle) return sinPrecio("El link de Mis Pichos tiene que llevar ?talle=…");
    u.search = "";
    const res = await traer(u.toString(), false);
    if (!res.ok) return sinPrecio(`Mis Pichos respondió ${res.status}`);
    const datos = decodificarTurboStream(await res.text()) as {
      loaderData?: Record<string, { product?: { sizes?: TalleMisPichos[] } } | undefined>;
    } | null;
    const producto = datos?.loaderData?.["routes/pdp"]?.product;
    if (!producto) return sinPrecio("Mis Pichos ya no tiene ese producto");
    const t = producto.sizes?.find((s) => s && String(s.id) === talle);
    if (!t) return sinPrecio("Mis Pichos ya no tiene ese tamaño");
    if (t.discontinued || !t.bestCents) return SIN_STOCK;
    return { precio: Math.round(t.bestCents / 100), error: null };
  } catch (e) {
    return sinPrecio(`Mis Pichos: ${e instanceof Error ? e.message : "error"}`);
  }
}

export async function leerMercadoLibre(url: string, token: string | null): Promise<LecturaPrecio> {
  const id = idCatalogoMercadoLibre(url);
  if (!id) return sinPrecio("El link de Mercado Libre tiene que tener el código de catálogo (MLA…)");
  if (!token) return sinPrecio("Mercado Libre no está conectado");
  try {
    const precio = await precioCatalogoMercadoLibre(id, token);
    return precio === null ? SIN_STOCK : { precio, error: null };
  } catch (e) {
    return sinPrecio(e instanceof Error ? e.message : "Mercado Libre: error");
  }
}
