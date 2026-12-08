import { NextRequest, NextResponse } from "next/server";
import { perfilAcceso } from "@/lib/permissions";
import { canjearCodigoMercadoLibre } from "@/lib/mercadolibre";

// Vuelta de la autorización de Mercado Libre: guarda el token y vuelve a Genera Informe.
export async function GET(req: NextRequest) {
  const volver = (estado: string) => {
    const res = NextResponse.redirect(new URL(`/scrapper/genera-informe?ml=${estado}`, req.nextUrl.origin));
    res.cookies.delete("ml_oauth_state");
    return res;
  };
  if (!(await perfilAcceso()).esAdmin) return NextResponse.redirect(new URL("/", req.nextUrl.origin));

  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  if (!code || !state || state !== req.cookies.get("ml_oauth_state")?.value) return volver("error");
  try {
    await canjearCodigoMercadoLibre(code, req.nextUrl.origin);
    return volver("ok");
  } catch (e) {
    console.error("Mercado Libre callback:", e);
    return volver("error");
  }
}
