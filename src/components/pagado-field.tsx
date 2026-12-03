"use client";

import { useState } from "react";

type Usuario = { id: number; nombre: string; apellido: string };

// Hoy en hora de Argentina, como YYYY-MM-DD (para el input de fecha).
function hoy() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());
}

// Tilde "Pagado" con quién pagó y la fecha de pago (obligatoria si está pagado).
export function PagadoField({
  usuarios,
  defaultPagado = false,
  defaultPagadoPorId = "",
  defaultFechaPago = "",
}: {
  usuarios: Usuario[];
  defaultPagado?: boolean;
  defaultPagadoPorId?: string;
  defaultFechaPago?: string; // YYYY-MM-DD
}) {
  const [pagado, setPagado] = useState(defaultPagado);
  const [fechaPago, setFechaPago] = useState(defaultFechaPago);

  const claseCampo = `w-full min-w-0 rounded-md border px-3 py-2 text-sm transition-colors ${
    pagado ? "border-gray-300 bg-white text-gray-900" : "border-gray-200 bg-gray-50 text-gray-400 cursor-not-allowed"
  }`;

  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center gap-2 text-sm font-medium text-gray-700 cursor-pointer">
        <input
          type="checkbox"
          name="pagado"
          className="h-4 w-4"
          checked={pagado}
          onChange={(e) => {
            setPagado(e.target.checked);
            // Al tildarlo propone la fecha de hoy.
            if (e.target.checked && !fechaPago) setFechaPago(hoy());
          }}
        />
        Pagado
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="text-xs text-gray-500">Pagado por</span>
          <select name="pagadoPorId" defaultValue={defaultPagadoPorId} disabled={!pagado} className={claseCampo}>
            <option value="">— Sin especificar —</option>
            {usuarios.map((u) => (
              <option key={u.id} value={u.id}>
                {u.apellido}, {u.nombre}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-xs text-gray-500">Fecha de pago</span>
          <input
            type="date"
            name="fechaPago"
            value={pagado ? fechaPago : ""}
            onChange={(e) => setFechaPago(e.target.value)}
            disabled={!pagado}
            required={pagado}
            className={claseCampo}
          />
        </label>
      </div>
    </div>
  );
}
