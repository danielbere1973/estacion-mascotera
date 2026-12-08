import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { estadoMercadoLibre } from "@/lib/mercadolibre";
import { TITULO_INFORME } from "@/lib/precios-mercado/calculo";
import { GenerarInforme } from "./generar-informe";

// Las tandas de lectura de la competencia son server actions: cada una lee hasta 5 productos.
export const maxDuration = 60;

// Scrapper › Genera Informe: arma el PDF "Estación Mascotera vs. el mercado" leyendo los
// precios de Puppis, Mercado Libre y Mis Pichos de los productos cargados en Vínculos.
// El acceso (solo administradores) lo controla el layout de /scrapper.
export default async function GeneraInformePage({ searchParams }: { searchParams: Promise<{ ml?: string }> }) {
  const { ml: resultadoMl } = await searchParams;
  const [ml, vinculos, ultimo] = await Promise.all([
    estadoMercadoLibre(),
    prisma.vinculoPrecioMercado.groupBy({ by: ["activo"], _count: true }),
    prisma.informePreciosMercado.findFirst({ orderBy: { fecha: "desc" }, select: { fecha: true } }),
  ]);
  const activos = vinculos.find((v) => v.activo)?._count ?? 0;
  const total = vinculos.reduce((s, v) => s + v._count, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-xl font-semibold text-gray-900">Genera Informe</h1>
        <Link
          href="/scrapper/genera-informe/vinculos"
          className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
        >
          🔗 Vínculos ({activos}
          {total !== activos ? ` de ${total}` : ""})
        </Link>
      </div>

      {resultadoMl === "ok" && (
        <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Mercado Libre quedó conectado.</p>
      )}
      {resultadoMl === "error" && (
        <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">No se pudo conectar Mercado Libre. Probá de nuevo.</p>
      )}

      {!ml.conectado && (
        <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p>
            Mercado Libre no está conectado: el informe sale con la columna de Mercado Libre vacía hasta que lo conectes.
          </p>
          {ml.configurado ? (
            <a
              href="/api/mercadolibre/conectar"
              className="inline-block rounded-md bg-yellow-400 px-3 py-1.5 font-semibold text-gray-900 hover:bg-yellow-300"
            >
              Conectar Mercado Libre
            </a>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled
                className="cursor-not-allowed rounded-md bg-gray-200 px-3 py-1.5 font-semibold text-gray-400"
              >
                Conectar Mercado Libre
              </button>
              <span className="text-xs">Pendiente: Mercado Libre todavía no habilitó la aplicación.</span>
            </div>
          )}
        </div>
      )}

      <GenerarInforme titulo={TITULO_INFORME} />

      <p className="text-xs text-gray-500">
        {ultimo
          ? `Último informe: ${ultimo.fecha.toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Argentina/Buenos_Aires" })}.`
          : "Todavía no se generó ningún informe."}{" "}
        Tarda un par de minutos: lee los precios de la competencia producto por producto.
        {ml.conectado && " Mercado Libre: conectado."}
      </p>
    </div>
  );
}
