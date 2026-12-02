"use client";

import { useMemo, useState } from "react";
import { formatCurrency } from "@/lib/format";

// Un pedacito de lo pendiente de cobro de una venta (mismo desglose que el resumen fijo).
// Las fechas vienen como "AAAA-MM-DD" (o null) para poder pasarlas del servidor.
export type RegistroPendiente = {
  venta: string;
  cliente: string;
  fechaVenta: string;
  medioPago: string;
  fechaAcreditacion: string | null;
  sinPago: boolean;
  monto: number;
};

// Valor de un campo para agrupar: clave para ordenar y texto para mostrar. Las claves con prefijo
// "~" (sin fecha / sin pago) quedan al final al ordenar.
type Valor = { clave: string; label: string };

const ddmmaa = (iso: string) => iso.split("-").reverse().join("/");
const MESES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
const mesLabel = (iso: string) => `${MESES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

const sinFechaAcred = (r: RegistroPendiente): Valor =>
  r.sinPago ? { clave: "~2", label: "Sin pago registrado" } : { clave: "~1", label: "Sin fecha de acreditación" };

const CAMPOS = {
  medio: { label: "Medio de pago", valor: (r: RegistroPendiente): Valor => ({ clave: r.medioPago || "Sin medio", label: r.medioPago || "Sin medio" }) },
  acreditacion: {
    label: "Fecha de acreditación",
    valor: (r: RegistroPendiente): Valor =>
      r.fechaAcreditacion && !r.sinPago ? { clave: r.fechaAcreditacion, label: ddmmaa(r.fechaAcreditacion) } : sinFechaAcred(r),
  },
  mesAcreditacion: {
    label: "Mes de acreditación",
    valor: (r: RegistroPendiente): Valor =>
      r.fechaAcreditacion && !r.sinPago ? { clave: r.fechaAcreditacion.slice(0, 7), label: mesLabel(r.fechaAcreditacion) } : sinFechaAcred(r),
  },
  estado: {
    label: "Estado",
    valor: (r: RegistroPendiente): Valor =>
      r.sinPago
        ? { clave: "3", label: "Sin pago registrado" }
        : r.fechaAcreditacion
          ? { clave: "1", label: "A acreditar" }
          : { clave: "2", label: "Sin fecha de acreditación" },
  },
  cliente: { label: "Cliente", valor: (r: RegistroPendiente): Valor => ({ clave: r.cliente, label: r.cliente }) },
  venta: { label: "Venta", valor: (r: RegistroPendiente): Valor => ({ clave: r.venta, label: r.venta }) },
  fechaVenta: { label: "Fecha de venta", valor: (r: RegistroPendiente): Valor => ({ clave: r.fechaVenta, label: ddmmaa(r.fechaVenta) }) },
  mesVenta: { label: "Mes de venta", valor: (r: RegistroPendiente): Valor => ({ clave: r.fechaVenta.slice(0, 7), label: mesLabel(r.fechaVenta) }) },
} as const;

type Campo = keyof typeof CAMPOS;
const NINGUNO = "";
type Medida = "importe" | "cantidad";

function valoresOrdenados(registros: RegistroPendiente[], campo: Campo | typeof NINGUNO): Valor[] {
  if (!campo) return [{ clave: "", label: "Total" }];
  const porClave = new Map<string, Valor>();
  for (const r of registros) {
    const v = CAMPOS[campo].valor(r);
    porClave.set(v.clave, v);
  }
  return [...porClave.values()].sort((a, b) => a.clave.localeCompare(b.clave, "es", { numeric: true, sensitivity: "base" }));
}

const selectClase = "rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm";

export function TablaDinamica({ registros }: { registros: RegistroPendiente[] }) {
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

  const mostrar = (n: number) =>
    Math.abs(n) < 0.005 ? <span className="text-gray-300">—</span> : medida === "importe" ? formatCurrency(n) : n;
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
                        {mostrar(celda(f.clave, c.clave))}
                      </td>
                    ))}
                  <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums text-gray-900">
                    {mostrar(totalFila(f.clave))}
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
                      {mostrar(totalColumna(c.clave))}
                    </td>
                  ))}
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{mostrar(totalGeneral)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
