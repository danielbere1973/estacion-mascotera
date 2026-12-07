"use client";

import { useState } from "react";
import { COLUMNAS_ALERTA, TITULO_ALERTA, type ResultadoAlerta } from "@/lib/scrapper/alerta-precios";
import { EXTENSIONES_ACEPTADAS, leerAlertaDeArchivo } from "@/lib/scrapper/leer-archivo";
import { ImpactarTN } from "./impactar-tn";

const pesos = (n: number | null) =>
  n === null ? "—" : `$ ${n.toLocaleString("es-AR", { maximumFractionDigits: 0 })}`;
const porcentaje = (n: number | null) =>
  n === null ? "—" : `${n > 0 ? "+" : ""}${n.toLocaleString("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

// Tu precio menos el porcentaje de "Arriba del mejor" (ej.: $ 44.070 con +32,8% → $ 29.615).
const precioConDescuento = (precio: number | null, arriba: number | null) =>
  precio === null || arriba === null ? null : Math.round(precio * (1 - arriba / 100));

export function AlertaPrecios() {
  const [archivo, setArchivo] = useState<string | null>(null);
  const [resultado, setResultado] = useState<ResultadoAlerta | null>(null);
  // Filas tildadas (por índice): son las que se publican con "Impactar cambios en TN".
  const [tildadas, setTildadas] = useState<Set<number>>(new Set());

  function alternar(i: number) {
    setTildadas((prev) => {
      const sig = new Set(prev);
      if (sig.has(i)) sig.delete(i);
      else sig.add(i);
      return sig;
    });
  }
  const [error, setError] = useState<string | null>(null);
  const [leyendo, setLeyendo] = useState(false);

  async function onArchivo(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    setArchivo(f.name);
    setResultado(null);
    setTildadas(new Set());
    setError(null);
    setLeyendo(true);
    try {
      const r = await leerAlertaDeArchivo(f);
      if (!r.filas.length) setError(`No encontré la tabla "${TITULO_ALERTA}" en el archivo.`);
      else setResultado(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo leer el archivo.");
    } finally {
      setLeyendo(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-xl border border-gray-200 bg-white p-4">
        <label htmlFor="archivo-scrapper" className="text-sm font-medium text-gray-700">
          Archivo del relevamiento (PDF, CSV o Excel)
        </label>
        <input
          id="archivo-scrapper"
          type="file"
          accept={EXTENSIONES_ACEPTADAS}
          onChange={onArchivo}
          disabled={leyendo}
          className="block w-full text-sm text-gray-600 file:mr-3 file:rounded-md file:border-0 file:bg-blue-600 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-white hover:file:bg-blue-700 disabled:opacity-50"
        />
        <p className="text-xs text-gray-400">El archivo se lee en tu navegador; no se guarda en el sistema.</p>
        {leyendo && <p className="text-sm text-gray-500">Leyendo {archivo}…</p>}
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>

      {resultado && (
        <div className="space-y-2 rounded-xl border border-gray-200 bg-white p-4">
          <div>
            <h2 className="text-sm font-semibold text-gray-800">
              {TITULO_ALERTA} <span className="font-normal text-gray-500">· {resultado.filas.length} productos</span>
            </h2>
            {resultado.descripcion && <p className="text-xs text-gray-500">{resultado.descripcion}</p>}
            <p className="text-xs text-gray-400">{archivo}</p>
          </div>
          <div className="max-h-[60dvh] overflow-auto rounded-lg border border-gray-100">
            <table className="min-w-full text-sm">
              <thead className="sticky top-0 z-10 bg-gray-50">
                <tr>
                  {COLUMNAS_ALERTA.map((c, i) => (
                    <th
                      key={c}
                      className={`whitespace-nowrap px-3 py-2 text-xs font-semibold text-gray-600 ${i < 3 ? "text-left" : "text-right"}`}
                    >
                      {c}
                    </th>
                  ))}
                  <th className="whitespace-nowrap px-3 py-2 text-right text-xs font-semibold text-gray-600">
                    Precio con descuento
                  </th>
                  <th className="whitespace-nowrap px-3 py-2 text-center text-xs font-semibold text-gray-600">
                    Elegir{tildadas.size > 0 && ` (${tildadas.size})`}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {resultado.filas.map((f, i) => (
                  <tr key={i} className={tildadas.has(i) ? "bg-blue-50" : "hover:bg-gray-50"}>
                    <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs text-gray-500">{f.sku ?? "—"}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-gray-800">{f.producto}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-gray-600">{f.presentacion}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right font-medium tabular-nums">{pesos(f.tuPrecio)}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{pesos(f.puppis)}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{pesos(f.mercadoLibre)}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{pesos(f.misPichos)}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right font-medium tabular-nums text-red-600">
                      {porcentaje(f.arribaDelMejor)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right font-medium tabular-nums text-green-700">
                      {pesos(precioConDescuento(f.tuPrecio, f.arribaDelMejor))}
                    </td>
                    <td className="px-3 py-1.5 text-center">
                      <input
                        type="checkbox"
                        checked={tildadas.has(i)}
                        onChange={() => alternar(i)}
                        aria-label={`Elegir ${f.producto} ${f.presentacion}`}
                        className="h-4 w-4 cursor-pointer accent-blue-600"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Al cambiar el archivo o los tildes se vuelve a armar la revisión. */}
          <ImpactarTN
            key={`${archivo}|${[...tildadas].sort((a, b) => a - b).join(",")}`}
            filas={resultado.filas.flatMap((f, i) =>
              tildadas.has(i)
                ? [{
                    clave: i,
                    sku: f.sku,
                    producto: f.producto,
                    presentacion: f.presentacion,
                    tuPrecio: f.tuPrecio,
                    precioNuevo: precioConDescuento(f.tuPrecio, f.arribaDelMejor),
                  }]
                : []
            )}
          />
        </div>
      )}
    </div>
  );
}
