// API oficial de Mercado Libre (Scrapper › Genera Informe): autorización OAuth y precio de
// productos de catálogo. Variables: MERCADOLIBRE_CLIENT_ID y MERCADOLIBRE_CLIENT_SECRET.
// La URL de retorno a configurar en la app de ML es <NEXT_PUBLIC_APP_URL>/api/mercadolibre/callback.
import { prisma } from "@/lib/prisma";

const API = "https://api.mercadolibre.com";

export function mercadoLibreConfigurado() {
  return !!process.env.MERCADOLIBRE_CLIENT_ID && !!process.env.MERCADOLIBRE_CLIENT_SECRET;
}

export function urlRetornoMercadoLibre(origen: string) {
  return `${process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || origen}/api/mercadolibre/callback`;
}

export function urlAutorizacionMercadoLibre(origen: string, state: string) {
  const q = new URLSearchParams({
    response_type: "code",
    client_id: process.env.MERCADOLIBRE_CLIENT_ID ?? "",
    redirect_uri: urlRetornoMercadoLibre(origen),
    state,
  });
  return `https://auth.mercadolibre.com.ar/authorization?${q}`;
}

type RespuestaToken = { access_token: string; refresh_token: string; expires_in: number; user_id: number };

async function pedirToken(cuerpo: Record<string, string>): Promise<RespuestaToken> {
  const res = await fetch(`${API}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      client_id: process.env.MERCADOLIBRE_CLIENT_ID ?? "",
      client_secret: process.env.MERCADOLIBRE_CLIENT_SECRET ?? "",
      ...cuerpo,
    }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Mercado Libre respondió ${res.status}: ${await res.text()}`);
  return (await res.json()) as RespuestaToken;
}

async function guardarToken(t: RespuestaToken) {
  const datos = {
    accessToken: t.access_token,
    refreshToken: t.refresh_token,
    // Margen de 5 minutos para no usar un token a punto de vencer.
    expiresAt: new Date(Date.now() + (t.expires_in - 300) * 1000),
  };
  await prisma.mercadoLibreConfig.upsert({ where: { userId: String(t.user_id) }, create: { userId: String(t.user_id), ...datos }, update: datos });
}

export async function canjearCodigoMercadoLibre(code: string, origen: string) {
  await guardarToken(await pedirToken({ grant_type: "authorization_code", code, redirect_uri: urlRetornoMercadoLibre(origen) }));
}

export async function estadoMercadoLibre() {
  const config = await prisma.mercadoLibreConfig.findFirst({ orderBy: { updatedAt: "desc" }, select: { userId: true, updatedAt: true } });
  return { configurado: mercadoLibreConfigurado(), conectado: !!config, userId: config?.userId ?? null };
}

// Token vigente; si venció, lo renueva con el refresh token (y guarda el nuevo).
export async function tokenMercadoLibre(): Promise<string | null> {
  const config = await prisma.mercadoLibreConfig.findFirst({ orderBy: { updatedAt: "desc" } });
  if (!config) return null;
  if (config.expiresAt > new Date()) return config.accessToken;
  const t = await pedirToken({ grant_type: "refresh_token", refresh_token: config.refreshToken });
  await guardarToken(t);
  return t.access_token;
}

// "https://www.mercadolibre.com.ar/p/MLA15135862" o una URL de mejorescompras → "MLA15135862".
export function idCatalogoMercadoLibre(url: string): string | null {
  return url.match(/\b(MLA\d{5,})\b/i)?.[1].toUpperCase() ?? null;
}

type ProductoCatalogo = { buy_box_winner?: { price?: number } | null; status?: string };
type ItemsCatalogo = { results?: { price?: number }[] };

// Precio de la publicación ganadora del catálogo; si no hay ganadora, el más bajo de sus publicaciones.
export async function precioCatalogoMercadoLibre(id: string, token: string): Promise<number | null> {
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
  const res = await fetch(`${API}/products/${id}`, { headers, cache: "no-store", signal: AbortSignal.timeout(20000) });
  if (res.status === 404) throw new Error("Mercado Libre ya no tiene ese producto de catálogo");
  if (!res.ok) throw new Error(`Mercado Libre respondió ${res.status}`);
  const prod = (await res.json()) as ProductoCatalogo;
  if (prod.buy_box_winner?.price) return Math.round(prod.buy_box_winner.price);

  const resItems = await fetch(`${API}/products/${id}/items`, { headers, cache: "no-store", signal: AbortSignal.timeout(20000) });
  if (!resItems.ok) return null;
  const precios = ((await resItems.json()) as ItemsCatalogo).results?.map((r) => r.price).filter((p): p is number => !!p) ?? [];
  return precios.length ? Math.round(Math.min(...precios)) : null;
}
