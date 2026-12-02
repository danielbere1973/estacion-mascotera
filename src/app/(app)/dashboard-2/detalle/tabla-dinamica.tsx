"use client";

import { useMemo, useState } from "react";
import { formatCurrency } from "@/lib/format";
import {
  CAMPOS,
  NINGUNO,
  valoresOrdenados,
  type Campo,
  type Medida,
  type RegistroPendiente,
} from "./pivot";

const selectClase = "rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm";

// hrefBase: concepto y fechas del detalle ("concepto=...&desde=...&hasta=..."), para armar el link
// a la composición de cada valor.
export function TablaDinamica({ registros, hrefBase }: { registros: RegistroPendiente[]; hrefBase: string }) {
  const [filas, setFilas] = useState<Campo>("cliente");
  const [columnas, setColumnas] = useState<Campo | typeof NINGUNO>("medio");
  const [medida, setMedida] = useState<Medida>("importe");

  const { valoresFila, valoresColumna, celda, totalFila, totalColumna, totalGeneral } = useMemo(() => {
    const valoresFila = valoresOrdenados(registros, filas);
    const valoresColumna = valoresOrdenados(registros, columnas);
    // Por celda se junta el importe y las ventas distintas (una venta puede tener varias partes).
    const acum = new Map<string, { importe: number; ventas: Set<string> }>();
    const sumar = (k: string, r: RegistroPendiente) => {
      const a = acum.get(k) ?? { importe: 0, ventas: new Set<string>() };
      a.importe += r.monto;
      a.ventas.add(r.venta);
      acum.set(k, a);
    };
    for (const r of registros) {
      const f = CAMPOS[filas].valor(r).clave;
      const c = columnas ? CAMPOS[columnas].valor(r).clave : "";
      sumar(`${f}|${c}`, r);
      sumar(`${f}|*`, r);
      sumar(`*|${c}`, r);
      sumar("*|*", r);
    }
    const leer = (k: string) => {
      const a = acum.get(k);
      if (!a) return 0;
      return medida === "importe" ? a.importe : a.ventas.size;
    };
    return {
      valoresFila,
      valoresColumna,
      celda: (f: string, c: string) => leer(`${f}|${c}`),
      totalFila: (f: string) => leer(`${f}|*`),
      totalColumna: (c: string) => leer(`*|${c}`),
      totalGeneral: leer("*|*"),
    };
  }, [registros, filas, columnas, medida]);

  // Cada valor abre en otra pestaña las partes que lo componen (null = sin filtrar por ese eje).
  const hrefComposicion = (vf: string | null, vc: string | null) => {
    const sp = new URLSearchParams(hrefBase);
    if (vf !== null) {
      sp.set("fila", filas);
      sp.set("vf", vf);
    }
    if (vc !== null && columnas) {
      sp.set("col", columnas);
      sp.set("vc", vc);
    }
    return `/dashboard-2/detalle/composicion?${sp}`;
  };
  const mostrar = (n: number, vf: string | null, vc: string | null) =>
    Math.abs(n) < 0.005 ? (
      <span className="text-gray-300">—</span>
    ) : (
      <a
        href={hrefComposicion(vf, vc)}
        target="_blank"
        rel="noopener noreferrer"
        title="Ver cómo se compone"
        className="text-blue-700 hover:underline"
      >
        {medida === "importe" ? formatCurrency(n) : n}
      </a>
    );
  const conColumnas = columnas !== NINGUNO;

  return (
    <section className="space-y-2 pt-4">
      <h2 className="text-sm font-semibold text-gray-700">Tabla dinámica</h2>
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-gray-200 bg-gray-50 p-3">
        <label className="space-y-1">
          <span className="block text-xs font-medium text-gray-500">Filas</span>
          <select
            value={filas}
            onChange={(e) => {
              const nuevo = e.target.value as Campo;
              setFilas(nuevo);
              // Filas y columnas no pueden ser el mismo campo.
              if (nuevo === columnas) setColumnas(NINGUNO);
            }}
            className={selectClase}
          >
            {(Object.keys(CAMPOS) as Campo[]).map((c) => (
              <option key={c} value={c}>{CAMPOS[c].label}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-xs font-medium text-gray-500">Columnas</span>
          <select value={columnas} onChange={(e) => setColumnas(e.target.value as Campo | typeof NINGUNO)} className={selectClase}>
            <option value={NINGUNO}>(ninguna)</option>
            {(Object.keys(CAMPOS) as Campo[])
              .filter((c) => c !== filas)
              .map((c) => (
                <option key={c} value={c}>{CAMPOS[c].label}</option>
              ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-xs font-medium text-gray-500">Valores</span>
          <select value={medida} onChange={(e) => setMedida(e.target.value as Medida)} className={selectClase}>
            <option value="importe">Suma de importe</option>
            <option value="cantidad">Cantidad de ventas</option>
          </select>
        </label>
        {conColumnas && (
          <button
            type="button"
            onClick={() => {
              setFilas(columnas as Campo);
              setColumnas(filas);
            }}
            className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100"
          >
            ⇄ Intercambiar
          </button>
        )}
      </div>

      {registros.length === 0 ? (
        <p className="text-sm text-gray-400">Sin pendientes en el período.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
                <th className="whitespace-nowrap px-3 py-2">{CAMPOS[filas].label}</th>
                {conColumnas &&
                  valoresColumna.map((c) => (
                    <th key={c.clave} className="whitespace-nowrap px-3 py-2 text-right">{c.label}</th>
                  ))}
                <th className="whitespace-nowrap px-3 py-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {valoresFila.map((f) => (
                <tr key={f.clave}>
                  <td className={`whitespace-nowrap px-3 py-2 ${f.clave.startsWith("~") ? "font-medium text-amber-600" : "text-gray-700"}`}>
                    {f.label}
                  </td>
                  {conColumnas &&
                    valoresColumna.map((c) => (
                      <td key={c.clave} className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-gray-900">
                        {mostrar(celda(f.clave, c.clave), f.clave, c.clave)}
                      </td>
                    ))}
                  <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums text-gray-900">
                    {mostrar(totalFila(f.clave), f.clave, null)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-gray-200 bg-gray-50 font-semibold">
                <td className="px-3 py-2">Total</td>
                {conColumnas &&
                  valoresColumna.map((c) => (
                    <td key={c.clave} className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                      {mostrar(totalColumna(c.clave), null, c.clave)}
                    </td>
                  ))}
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{mostrar(totalGeneral, null, null)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
