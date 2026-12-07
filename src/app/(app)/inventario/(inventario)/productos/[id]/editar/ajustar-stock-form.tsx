"use client";

import { useState } from "react";
import { ConfirmSubmitButton } from "@/components/confirm-button";

export function AjustarStockForm({
  productoId,
  stockActual,
  action,
}: {
  productoId: number;
  stockActual: number;
  action: (formData: FormData) => Promise<void>;
}) {
  const [stockNuevo, setStockNuevo] = useState(String(stockActual));

  const valor = Number(stockNuevo);
  const valido = stockNuevo !== "" && Number.isInteger(valor) && valor >= 0;
  const diferencia = valido ? valor - stockActual : 0;

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="productoId" value={productoId} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <label className="text-xs text-gray-500">Stock en el sistema</label>
          <p className="rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-sm font-medium text-gray-700">
            {stockActual}
          </p>
        </div>
        <div className="space-y-1">
          <label htmlFor="stockNuevo" className="text-xs text-gray-500">Stock real (contado)</label>
          <input
            id="stockNuevo"
            name="stockNuevo"
            type="number"
            inputMode="numeric"
            step="1"
            min={0}
            required
            value={stockNuevo}
            onChange={(e) => setStockNuevo(e.target.value)}
            className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
          />
          {valido && diferencia !== 0 && (
            <p className={`text-xs font-medium ${diferencia > 0 ? "text-green-600" : "text-red-600"}`}>
              {diferencia > 0 ? `+${diferencia}` : diferencia} unidades
            </p>
          )}
        </div>
        <div className="space-y-1">
          <label htmlFor="motivo" className="text-xs text-gray-500">Motivo (opcional)</label>
          <input
            id="motivo"
            name="motivo"
            type="text"
            maxLength={200}
            placeholder="Ej: conteo, roto, vencido…"
            className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
          />
        </div>
      </div>
      <ConfirmSubmitButton
        confirmMessage={`¿Cambiar el stock de ${stockActual} a ${stockNuevo}? No genera compra ni gasto.`}
        disabled={!valido || diferencia === 0}
        className="w-full rounded-md bg-amber-600 px-3 py-2 text-sm font-medium text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto sm:py-1.5 sm:text-xs"
      >
        Ajustar stock
      </ConfirmSubmitButton>
    </form>
  );
}
