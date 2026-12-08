import { randomBytes } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { perfilAcceso } from "@/lib/permissions";
import { mercadoLibreConfigurado, urlAutorizacionMercadoLibre } from "@/lib/mercadolibre";

// "Conectar Mercado Libre" (Scrapper › Genera Informe): manda a autorizar la app en ML.
// El state va en una cookie para comprobarlo en el callback.
export async function GET(req: NextRequest) {
  if (!(await perfilAcceso()).esAdmin) return NextResponse.redirect(new URL("/", req.nextUrl.origin));
  if (!mercadoLibreConfigurado()) {
    return NextResponse.json({ error: "Faltan MERCADOLIBRE_CLIENT_ID y MERCADOLIBRE_CLIENT_SECRET en las variables de entorno." }, { status: 500 });
  }
  const state = randomBytes(16).toString("hex");
  const res = NextResponse.redirect(urlAutorizacionMercadoLibre(req.nextUrl.origin, state));
  res.cookies.set("ml_oauth_state", state, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 600, path: "/" });
  return res;
}
