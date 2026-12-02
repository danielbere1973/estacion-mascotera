"use client";

import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { MesSerie } from "@/lib/cashflow";
import { formatCurrency } from "@/lib/format";

// Gráfico mensual de los indicadores de Dashboard 2: se eligen qué series ver, el rango de meses
// y si va en líneas o barras. Colores fijos por serie (no cambian al prender/apagar otras).
const SERIES = [
  { clave: "ingresos", label: "Total de Ingresos", color: "#2a78d6" },
  { clave: "egresos", label: "Total de Egresos", color: "#eb6834" },
  { clave: "rentabilidad", label: "Rentabilidad Neta", color: "#1baf7a" },
  { clave: "pendientesCobro", label: "Ingresos pendientes de cobro", color: "#eda100" },
  { clave: "pendientesPago", label: "Egresos pendientes de pago", color: "#e87ba4" },
] as const;
type ClaveSerie = (typeof SERIES)[number]["clave"];

const MESES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
const mesLabel = (mes: string) => `${MESES[Number(mes.slice(5, 7)) - 1]} ${mes.slice(2, 4)}`;
const mesLargo = (mes: string) => `${MESES[Number(mes.slice(5, 7)) - 1]} ${mes.slice(0, 4)}`;

// Eje Y compacto: $1,2M / $350k.
const compacto = (n: number) => {
  const abs = Math.abs(n);
  const signo = n < 0 ? "−" : "";
  if (abs >= 1_000_000) return `${signo}$${(abs / 1_000_000).toLocaleString("es-AR", { maximumFractionDigits: 1 })}M`;
  if (abs >= 1_000) return `${signo}$${Math.round(abs / 1_000)}k`;
  return `${signo}$${Math.round(abs)}`;
};

const selectClase = "rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm";

export function GraficoMensual({ serie }: { serie: MesSerie[] }) {
  const meses = serie.map((s) => s.mes);
  const [desde, setDesde] = useState(meses[Math.max(0, meses.length - 12)] ?? "");
  const [hasta, setHasta] = useState(meses[meses.length - 1] ?? "");
  const [visibles, setVisibles] = useState<Set<ClaveSerie>>(new Set(["ingresos", "egresos", "rentabilidad"]));
  const [tipo, setTipo] = useState<"lineas" | "barras">("lineas");
  const [verTabla, setVerTabla] = useState(false);

  if (serie.length === 0) return <p className="text-sm text-gray-400">Todavía no hay movimientos cargados.</p>;

  const [ini, fin] = desde <= hasta ? [desde, hasta] : [hasta, desde];
  const datos = serie.filter((s) => s.mes >= ini && s.mes <= fin).map((s) => ({ ...s, label: mesLabel(s.mes) }));
  const activas = SERIES.filter((s) => visibles.has(s.clave));
  const toggle = (clave: ClaveSerie) =>
    setVisibles((v) => {
      const nuevo = new Set(v);
      if (nuevo.has(clave)) nuevo.delete(clave);
      else nuevo.add(clave);
      return nuevo;
    });

  const ejes = (
    <>
      <CartesianGrid stroke="#e5e7eb" vertical={false} />
      <XAxis dataKey="label" tick={{ fontSize: 12, fill: "#6b7280" }} tickLine={false} axisLine={{ stroke: "#d1d5db" }} />
      <YAxis tickFormatter={compacto} tick={{ fontSize: 12, fill: "#6b7280" }} tickLine={false} axisLine={false} width={64} />
      <ReferenceLine y={0} stroke="#9ca3af" />
      <Tooltip
        formatter={(valor, nombre) => [formatCurrency(Number(valor)), nombre]}
        labelFormatter={(_, payload) => (payload?.[0]?.payload?.mes ? mesLargo(payload[0].payload.mes) : "")}
        contentStyle={{ fontSize: 12, borderRadius: 8, borderColor: "#e5e7eb" }}
        cursor={tipo === "barras" ? { fill: "#f3f4f6" } : { stroke: "#9ca3af" }}
      />
      <Legend wrapperStyle={{ fontSize: 12 }} />
    </>
  );

  return (
    <div className="space-y-3">
      {/* Filtros en una fila */}
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-gray-200 bg-gray-50 p-3">
        <label className="space-y-1">
          <span className="block text-xs font-medium text-gray-500">Desde</span>
          <select value={desde} onChange={(e) => setDesde(e.target.value)} className={selectClase}>
            {meses.map((m) => (
              <option key={m} value={m}>{mesLargo(m)}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-xs font-medium text-gray-500">Hasta</span>
          <select value={hasta} onChange={(e) => setHasta(e.target.value)} className={selectClase}>
            {meses.map((m) => (
              <option key={m} value={m}>{mesLargo(m)}</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => {
            setDesde(meses[0]);
            setHasta(meses[meses.length - 1]);
          }}
          className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100"
        >
          Desde el inicio
        </button>
        <div className="flex overflow-hidden rounded-md border border-gray-300 text-sm">
          {(["lineas", "barras"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTipo(t)}
              className={`px-3 py-1.5 ${tipo === t ? "bg-gray-800 text-white" : "bg-white text-gray-600 hover:bg-gray-100"}`}
            >
              {t === "lineas" ? "Líneas" : "Barras"}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setVerTabla((v) => !v)}
          className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100"
        >
          {verTabla ? "Ver gráfico" : "Ver tabla"}
        </button>
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {SERIES.map((s) => (
          <label key={s.clave} className="flex cursor-pointer items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={visibles.has(s.clave)} onChange={() => toggle(s.clave)} />
            <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: s.color }} />
            {s.label}
          </label>
        ))}
      </div>

      {activas.length === 0 ? (
        <p className="text-sm text-gray-400">Elegí al menos un indicador.</p>
      ) : verTabla ? (
        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
                <th className="px-3 py-2">Mes</th>
                {activas.map((s) => (
                  <th key={s.clave} className="whitespace-nowrap px-3 py-2 text-right">{s.label}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {datos.map((d) => (
                <tr key={d.mes}>
                  <td className="whitespace-nowrap px-3 py-2 text-gray-700">{mesLargo(d.mes)}</td>
                  {activas.map((s) => (
                    <td key={s.clave} className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-gray-900">
                      {formatCurrency(d[s.clave])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-gray-200 bg-gray-50 font-semibold">
                <td className="px-3 py-2">Total</td>
                {activas.map((s) => (
                  <td key={s.clave} className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {formatCurrency(datos.reduce((a, d) => a + d[s.clave], 0))}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <div className="rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
          <ResponsiveContainer width="100%" height={340}>
            {tipo === "lineas" ? (
              <LineChart data={datos} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                {ejes}
                {activas.map((s) => (
                  <Line
                    key={s.clave}
                    type="monotone"
                    dataKey={s.clave}
                    name={s.label}
                    stroke={s.color}
                    strokeWidth={2}
                    dot={{ r: 4, fill: s.color, stroke: "#fff", strokeWidth: 2 }}
                    activeDot={{ r: 6, stroke: "#fff", strokeWidth: 2 }}
                  />
                ))}
              </LineChart>
            ) : (
              <BarChart data={datos} margin={{ top: 8, right: 12, bottom: 0, left: 0 }} barGap={2}>
                {ejes}
                {activas.map((s) => (
                  <Bar key={s.clave} dataKey={s.clave} name={s.label} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={28} />
                ))}
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
