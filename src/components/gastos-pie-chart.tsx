"use client";

import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { formatCurrency } from "@/lib/format";

const COLORS = ["#2563eb", "#16a34a", "#f59e0b", "#dc2626", "#7c3aed", "#0891b2", "#db2777", "#65a30d", "#6b7280"];

// Torta de gastos por categoría. Recibe los gastos sueltos (o ya sumados) y suma los de la misma
// categoría, así cada categoría es una sola porción. De mayor a menor.
export function GastosPieChart({
  data,
}: {
  data: { categoria: string; monto: number }[];
}) {
  const totales = new Map<string, number>();
  for (const g of data) {
    const categoria = g.categoria || "Sin categoría";
    totales.set(categoria, (totales.get(categoria) ?? 0) + g.monto);
  }
  const porCategoria = [...totales]
    .map(([categoria, monto]) => ({ categoria, monto: Math.round(monto * 100) / 100 }))
    .filter((g) => g.monto > 0)
    .sort((a, b) => b.monto - a.monto);

  if (porCategoria.length === 0) {
    return (
      <p className="flex h-64 items-center justify-center text-sm text-gray-400">
        No hay gastos registrados en este período.
      </p>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={260}>
      <PieChart>
        <Pie
          data={porCategoria}
          dataKey="monto"
          nameKey="categoria"
          cx="50%"
          cy="50%"
          outerRadius={90}
          label={(entry) => (entry as unknown as { categoria: string }).categoria}
        >
          {porCategoria.map((g, index) => (
            <Cell key={g.categoria} fill={COLORS[index % COLORS.length]} />
          ))}
        </Pie>
        <Tooltip formatter={(value) => formatCurrency(Number(value))} />
        <Legend />
      </PieChart>
    </ResponsiveContainer>
  );
}
