const USER_AGENT = "Sistema-EM-Sync (danielbere@gmail.com)";

export type CategoriaTN = {
  id: number;
  name: { es?: string };
  parent: number | null;
};

export type VarianteTN = {
  id: number;
  sku: string | null;
  values?: { es?: string }[]; // valores de la variante, ej. [{ es: "15 kg" }]
};

export type ImagenTN = {
  id: number;
  src: string;
};

export type ProductoTN = {
  id: number;
  name: { es?: string };
  variants: VarianteTN[];
  categories: { id: number; name: { es?: string } }[];
  images?: ImagenTN[];
};

async function tiendanubeFetch<T>(storeId: string, accessToken: string, path: string): Promise<T> {
  const res = await fetch(`https://api.tiendanube.com/v1/${storeId}${path}`, {
    headers: { Authentication: `bearer ${accessToken}`, "User-Agent": USER_AGENT },
  });
  if (!res.ok) throw new Error(`Error Tiendanube ${path}: ${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}

// No pagina: hoy hay 68 categorías, per_page=100 alcanza. Si el árbol crece
// por encima de 100 hay que agregarle paginación igual que a los productos.
export async function traerCategoriasTiendanube(storeId: string, accessToken: string): Promise<CategoriaTN[]> {
  return tiendanubeFetch<CategoriaTN[]>(storeId, accessToken, "/categories?per_page=100");
}

export async function traerProductosTiendanube(storeId: string, accessToken: string): Promise<ProductoTN[]> {
  const productos: ProductoTN[] = [];
  let page = 1;
  const perPage = 50;
  while (true) {
    const data = await tiendanubeFetch<ProductoTN[]>(storeId, accessToken, `/products?page=${page}&per_page=${perPage}`);
    if (data.length === 0) break;
    productos.push(...data);
    if (data.length < perPage) break;
    page++;
  }
  return productos;
}

// ---------- Precios por variante (Scrapper › Impactar cambios en TN) ----------

type VariantePrecioTN = {
  id: number;
  product_id: number;
  sku: string | null;
  price: string | null;
  promotional_price: string | null;
  stock?: number | null; // null = stock infinito
  values?: { es?: string }[];
};

export type VarianteConPrecioTN = {
  productId: number;
  variantId: number;
  sku: string | null;
  nombre: string; // "Nombre de la publicación - valor1 - valor2"
  precio: number | null;
  precioPromocional: number | null;
  stock?: number | null; // null = sin control de stock (infinito)
};

const aNumero = (v: string | null) => (v === null || v === "" ? null : Number(v));

// Pedido con reintento si Tiendanube responde 429 (límite de pedidos por segundo).
async function tiendanubePedido(storeId: string, accessToken: string, path: string, init?: RequestInit): Promise<Response> {
  for (let intento = 0; ; intento++) {
    const res = await fetch(`https://api.tiendanube.com/v1/${storeId}${path}`, {
      ...init,
      headers: {
        Authentication: `bearer ${accessToken}`,
        "User-Agent": USER_AGENT,
        "Content-Type": "application/json",
      },
    });
    if (res.status !== 429 || intento >= 5) return res;
    const espera = Number(res.headers.get("x-rate-limit-reset")) || 1000;
    await new Promise((r) => setTimeout(r, Math.min(espera, 5000)));
  }
}

// Todas las variantes de la tienda con su precio de lista y promocional.
export async function traerVariantesConPrecioTiendanube(storeId: string, accessToken: string): Promise<VarianteConPrecioTN[]> {
  const variantes: VarianteConPrecioTN[] = [];
  const perPage = 200;
  for (let page = 1; ; page++) {
    const res = await tiendanubePedido(storeId, accessToken, `/products?page=${page}&per_page=${perPage}&fields=id,name,variants`);
    // Tiendanube responde 404 cuando se pide una página después de la última.
    if (res.status === 404) break;
    if (!res.ok) throw new Error(`Error Tiendanube /products: ${res.status} ${await res.text()}`);
    const data = (await res.json()) as { id: number; name: { es?: string }; variants: VariantePrecioTN[] }[];
    for (const p of data) {
      for (const v of p.variants) {
        const valores = (v.values ?? []).map((x) => x.es?.trim()).filter(Boolean);
        variantes.push({
          productId: p.id,
          variantId: v.id,
          sku: v.sku?.trim() || null,
          nombre: [p.name?.es?.trim() ?? "", ...valores].join(" - "),
          precio: aNumero(v.price),
          precioPromocional: aNumero(v.promotional_price),
          stock: v.stock ?? null,
        });
      }
    }
    if (data.length < perPage) break;
  }
  return variantes;
}

export async function traerVarianteTiendanube(storeId: string, accessToken: string, productId: number, variantId: number) {
  const res = await tiendanubePedido(storeId, accessToken, `/products/${productId}/variants/${variantId}`);
  if (!res.ok) throw new Error(`Tiendanube respondió ${res.status} al leer la variante.`);
  const v = (await res.json()) as VariantePrecioTN;
  return { sku: v.sku?.trim() || null, precio: aNumero(v.price), precioPromocional: aNumero(v.promotional_price) };
}

// Cambia el precio que ve el cliente: el promocional si la variante está en oferta
// (el de lista queda tachado), si no el de lista.
export async function actualizarPrecioVarianteTiendanube(
  storeId: string,
  accessToken: string,
  productId: number,
  variantId: number,
  campo: "price" | "promotional_price",
  precio: number
) {
  const res = await tiendanubePedido(storeId, accessToken, `/products/${productId}/variants/${variantId}`, {
    method: "PUT",
    body: JSON.stringify({ [campo]: precio.toFixed(2) }),
  });
  if (!res.ok) throw new Error(`Tiendanube respondió ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

// categorias: ids de las categorías de Tiendanube del producto (ver traerCategoriasTiendanube).
export type DatosTN = { nombre: string | null; foto: string | null; categorias: number[] };

// Nombre y foto principal de Tiendanube por SKU (en mayúsculas). Si el producto tiene
// varias variantes, el nombre lleva los valores de la variante: "Nombre - 15 kg".
export async function traerDatosPorSkuTiendanube(storeId: string, accessToken: string): Promise<Map<string, DatosTN>> {
  const productos = await traerProductosTiendanube(storeId, accessToken);
  const datosPorSku = new Map<string, DatosTN>();
  for (const producto of productos) {
    const foto = producto.images?.[0]?.src ?? null;
    const nombreProducto = producto.name?.es?.trim() || null;
    const categorias = (producto.categories ?? []).map((c) => c.id);
    for (const variante of producto.variants) {
      const sku = variante.sku?.trim().toUpperCase();
      if (!sku || datosPorSku.has(sku)) continue;
      const valores = (variante.values ?? []).map((v) => v.es?.trim()).filter(Boolean).join(" / ");
      const nombre =
        nombreProducto && valores && producto.variants.length > 1 ? `${nombreProducto} - ${valores}` : nombreProducto;
      datosPorSku.set(sku, { nombre, foto, categorias });
    }
  }
  return datosPorSku;
}
