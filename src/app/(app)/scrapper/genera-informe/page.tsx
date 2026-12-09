import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { estadoMercadoLibre } from "@/lib/mercadolibre";
import { TITULO_INFORME } from "@/lib/precios-mercado/calculo";
import { GenerarInforme } from "./generar-informe";
import type { ResumenLog } from "./actions";

const CANTIDAD_LOG = 50;
const fechaHora = (d: Date) =>
  d.toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Argentina/Buenos_Aires" });

// Las tandas de lectura de la competencia son server actions: cada una lee hasta 5 productos.
export const maxDuration = 60;

// Scrapper › Genera Informe: arma el PDF "Estación Mascotera vs. el mercado" leyendo los
// precios de Puppis, Mercado Libre y Mis Pichos de los productos cargados en Vínculos.
// El acceso (solo administradores) lo controla el layout de /scrapper.
export default async function GeneraInformePage({ searchParams }: { searchParams: Promise<{ ml?: string }> }) {
  const { ml: resultadoMl } = await searchParams;
  const [ml, vinculos, informes, totalInformes] = await Promise.all([
    estadoMercadoLibre(),
    prisma.vinculoPrecioMercado.groupBy({ by: ["activo"], _count: true }),
    prisma.informePreciosMercado.findMany({
      orderBy: { fecha: "desc" },
      take: CANTIDAD_LOG,
      select: { id: true, fecha: true, usuarioId: true, resumenJson: true },
    }),
    prisma.informePreciosMercado.count(),
  ]);
  const ids = [...new Set(informes.map((i) => i.usuarioId).filter((x): x is number => x !== null))];
  const usuarios = new Map(
    (await prisma.usuario.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true, apellido: true } })).map((u) => [
      u.id,
      `${u.nombre} ${u.apellido}`.trim(),
    ]),
  );
  const activos = vinculos.find((v) => v.activo)?._count ?? 0;
  const total = vinculos.reduce((s, v) => s + v._count, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold text-gray-900">Genera Informe</h1>
          <span className="rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
            🚧 En construcción
          </span>
        </div>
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
        Tarda un par de minutos: lee los precios de la competencia producto por producto.
        {ml.conectado && " Mercado Libre: conectado."}
      </p>

      <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-base font-semibold text-gray-900">Log de informes generados</p>
          <p className="text-xs text-gray-500">
            {totalInformes > CANTIDAD_LOG ? `Últimos ${CANTIDAD_LOG} de ${totalInformes}` : `${totalInformes} en total`}
          </p>
        </div>
        {informes.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left text-xs text-gray-600">
                <tr>
                  <th className="px-3 py-2">Fecha</th>
                  <th className="px-3 py-2">Generado por</th>
                  <th className="px-3 py-2 text-right">Leídos</th>
                  <th className="px-3 py-2 text-right">Comparados</th>
                  <th className="px-3 py-2 text-right text-green-700">Más baratos</th>
                  <th className="px-3 py-2 text-right">En línea</th>
                  <th className="px-3 py-2 text-right text-red-700">Más caros</th>
                  <th className="px-3 py-2 text-right">Alertas</th>
                </tr>
              </thead>
              <tbody>
                {informes.map((inf, i) => {
                  const r = inf.resumenJson as ResumenLog | null;
                  const celda = (v: number | undefined) => <td className="px-3 py-1.5 text-right tabular-nums">{v ?? "—"}</td>;
                  return (
                    <tr key={inf.id} className={i % 2 === 1 ? "bg-gray-100" : "bg-white"}>
                      <td className="whitespace-nowrap px-3 py-1.5">{fechaHora(inf.fecha)}</td>
                      <td className="whitespace-nowrap px-3 py-1.5">{(inf.usuarioId && usuarios.get(inf.usuarioId)) || "—"}</td>
                      {celda(r?.leidos)}
                      {celda(r?.comparados)}
                      {celda(r?.barato)}
                      {celda(r?.linea)}
                      {celda(r?.caro)}
                      {celda(r?.alertas)}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-gray-500">Todavía no se generó ningún informe.</p>
        )}
      </div>
    </div>
  );
}
