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

  // Ocupa las dos columnas del formulario: a la izquierda el tilde con "Pagado por" y a la derecha la fecha.
  return (
    <div className="grid grid-cols-1 gap-3 sm:col-span-2 sm:grid-cols-2">
      <div className="flex flex-col gap-2">
        <label className="flex h-5 items-center gap-2 text-sm font-medium text-gray-700 cursor-pointer">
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
        <select
          name="pagadoPorId"
          defaultValue={defaultPagadoPorId}
          disabled={!pagado}
          aria-label="Pagado por"
          className={claseCampo}
        >
          <option value="">— Sin especificar —</option>
          {usuarios.map((u) => (
            <option key={u.id} value={u.id}>
              {u.apellido}, {u.nombre}
            </option>
          ))}
        </select>
      </div>
      <label className="flex flex-col gap-2">
        <span className="flex h-5 items-center text-sm font-medium text-gray-700">Fecha de pago</span>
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
  );
}
