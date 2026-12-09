"use client";

import { useState, useTransition } from "react";
import { listarLogAnalisisInformes, type EntradaLogInforme } from "./actions";

const formatoFecha = new Intl.DateTimeFormat("es-AR", {
  timeZone: "America/Argentina/Buenos_Aires",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

// Botón "Log de Actividades": muestra lo hecho en Analisis Informes (informes cargados y
// limpiados, precios publicados en Tiendanube y productos que pasaron a Exclusiones).
// Se vuelve a leer cada vez que se abre.
export function BotonLogActividades() {
  const [abierto, setAbierto] = useState(false);
  const [entradas, setEntradas] = useState<EntradaLogInforme[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, startCarga] = useTransition();

  function abrir() {
    setAbierto(true);
    setError(null);
    startCarga(async () => {
      try {
        setEntradas(await listarLogAnalisisInformes());
      } catch (e) {
        setError(e instanceof Error ? e.message : "No se pudo leer el log.");
      }
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={abrir}
        className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
      >
        Log de Actividades
      </button>

      {abierto && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
          onClick={() => setAbierto(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="titulo-log-informes"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[85dvh] w-full max-w-3xl flex-col rounded-t-xl bg-white shadow-xl sm:rounded-xl"
          >
            <div className="flex items-center justify-between gap-3 border-b border-gray-200 px-4 py-3">
              <div>
                <h2 id="titulo-log-informes" className="text-sm font-semibold text-gray-900">
                  Log de Actividades · Analisis Informes
                </h2>
                <p className="text-xs text-gray-500">Últimos 200 movimientos, del más nuevo al más viejo.</p>
              </div>
              <button
                type="button"
                onClick={() => setAbierto(false)}
                className="rounded-md px-2 py-1 text-sm text-gray-500 hover:bg-gray-100"
                aria-label="Cerrar"
              >
                ✕
              </button>
            </div>
            <div className="overflow-auto">
              {error ? (
                <p className="px-4 py-6 text-sm text-red-600">{error}</p>
              ) : cargando && !entradas ? (
                <p className="px-4 py-6 text-sm text-gray-500">Cargando…</p>
              ) : !entradas?.length ? (
                <p className="px-4 py-6 text-sm text-gray-500">Todavía no hay actividad registrada.</p>
              ) : (
                <ul className="divide-y divide-gray-100">
                  {entradas.map((e) => (
                    <li key={e.id} className="px-4 py-2 text-sm">
                      <p className="text-xs text-gray-500">
                        <span className="tabular-nums">{formatoFecha.format(new Date(e.fecha))}</span> · {e.usuario}
                      </p>
                      <p className="text-gray-800">{e.detalle}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
