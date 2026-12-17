"use client";

import { useMemo, useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatCurrency } from "@/lib/format";
import type { PuntoEvolucion } from "@/lib/cashflow";

// Colores probados para daltonismo; Egresos además va punteada para no depender solo del color.
const SERIES = [
  { clave: "ingresos", label: "Ingresos", color: "#2563eb", punteada: false },
  { clave: "egresos", label: "Egresos", color: "#ea580c", punteada: true },
  { clave: "rentabilidadSinStock", label: "Rentabilidad Neta sin stock", color: "#0f766e", punteada: false },
] as const;

// Montos cortos para el eje: $1,2 M, $350 k.
function montoCorto(n: number) {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `$${(n / 1_000_000).toLocaleString("es-AR", { maximumFractionDigits: 1 })} M`;
  if (abs >= 1_000) return `$${Math.round(n / 1_000).toLocaleString("es-AR")} k`;
  return `$${Math.round(n)}`;
}

// Evolución de Ingresos, Egresos y Rentabilidad Neta sin stock en Dashboard 2. "Acumulado" suma desde
// el inicio del período (el último punto coincide con los cuadros); la otra vista muestra cada día o mes.
export function EvolucionChart({ puntos, agrupado }: { puntos: PuntoEvolucion[]; agrupado: "dia" | "mes" }) {
  const [acumulado, setAcumulado] = useState(true);
  const data = useMemo(() => {
    if (!acumulado) return puntos;
    const suma = { ingresos: 0, egresos: 0, rentabilidadSinStock: 0 };
    return puntos.map((p) => {
      suma.ingresos += p.ingresos;
      suma.egresos += p.egresos;
      suma.rentabilidadSinStock += p.rentabilidadSinStock;
      return { etiqueta: p.etiqueta, ...suma };
    });
  }, [puntos, acumulado]);

  const opciones = [
    { valor: true, label: "Acumulado" },
    { valor: false, label: agrupado === "mes" ? "Por mes" : "Por día" },
  ];

  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <div className="inline-flex rounded-md border border-gray-200 p-0.5 text-xs">
          {opciones.map((o) => (
            <button
              key={o.label}
              type="button"
              onClick={() => setAcumulado(o.valor)}
              aria-pressed={acumulado === o.valor}
              className={`rounded px-2.5 py-1 ${acumulado === o.valor ? "bg-gray-800 text-white" : "text-gray-600 hover:bg-gray-100"}`}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
      <ResponsiveContainer width="100%" height={260}>
        <LineChart data={data} margin={{ top: 5, right: 10, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="#f3f4f6" vertical={false} />
          <XAxis dataKey="etiqueta" tick={{ fontSize: 11, fill: "#6b7280" }} tickLine={false} axisLine={{ stroke: "#e5e7eb" }} minTickGap={16} />
          <YAxis tickFormatter={montoCorto} tick={{ fontSize: 11, fill: "#6b7280" }} tickLine={false} axisLine={false} width={62} />
          <ReferenceLine y={0} stroke="#9ca3af" />
          <Tooltip formatter={(value) => formatCurrency(Number(value))} labelClassName="font-medium text-gray-700" />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {SERIES.map((s) => (
            <Line
              key={s.clave}
              type="monotone"
              dataKey={s.clave}
              name={s.label}
              stroke={s.color}
              strokeWidth={2}
              strokeDasharray={s.punteada ? "6 4" : undefined}
              dot={data.length <= 31 ? { r: 2.5 } : false}
              activeDot={{ r: 5 }}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
