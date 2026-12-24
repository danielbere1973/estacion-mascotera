"use client";

import { Fragment, useMemo, useState } from "react";

type Cliente = {
  id: number;
  nombre: string;
  apellido: string;
  email: string | null;
};

const TAMANIO_GRUPO = 10;

type Grupo = { clave: string; titulo: string; clientes: Cliente[] };

// Grupos fijos de a 10 clientes con email (un grupo completo = 10 envíos). Los que no tienen
// email no se pueden elegir: van todos juntos al final.
function armarGrupos(clientes: Cliente[]): Grupo[] {
  const conEmail = clientes.filter((c) => c.email);
  const sinEmail = clientes.filter((c) => !c.email);
  const grupos: Grupo[] = [];
  for (let i = 0; i < conEmail.length; i += TAMANIO_GRUPO) {
    const numero = i / TAMANIO_GRUPO + 1;
    grupos.push({
      clave: String(numero),
      titulo: `Grupo ${numero}`,
      clientes: conEmail.slice(i, i + TAMANIO_GRUPO),
    });
  }
  if (sinEmail.length > 0) grupos.push({ clave: "sin-email", titulo: "Sin email", clientes: sinEmail });
  return grupos;
}

export function SeleccionClientes({
  clientes,
  seleccionados,
  onCambiarSeleccionados,
}: {
  clientes: Cliente[];
  seleccionados: Set<number>;
  onCambiarSeleccionados: (seleccionados: Set<number>) => void;
}) {
  const [busqueda, setBusqueda] = useState("");
  const [abiertos, setAbiertos] = useState<Set<string>>(new Set());
  const buscando = busqueda.trim() !== "";

  const filtrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    if (!q) return clientes;
    return clientes.filter((c) => `${c.nombre} ${c.apellido}`.toLowerCase().includes(q));
  }, [clientes, busqueda]);

  const grupos = useMemo(() => armarGrupos(clientes), [clientes]);
  const todosAbiertos = grupos.length > 0 && grupos.every((g) => abiertos.has(g.clave));

  const seleccionables = filtrados.filter((c) => c.email);
  const todosSeleccionados =
    seleccionables.length > 0 && seleccionables.every((c) => seleccionados.has(c.id));

  // Tilda todos los de la lista; si ya estaban todos tildados, los destilda.
  function alternarVarios(lista: Cliente[]) {
    const nuevo = new Set(seleccionados);
    const todos = lista.every((c) => seleccionados.has(c.id));
    lista.forEach((c) => (todos ? nuevo.delete(c.id) : nuevo.add(c.id)));
    onCambiarSeleccionados(nuevo);
  }

  function alternarUno(id: number) {
    const nuevo = new Set(seleccionados);
    if (nuevo.has(id)) {
      nuevo.delete(id);
    } else {
      nuevo.add(id);
    }
    onCambiarSeleccionados(nuevo);
  }

  function alternarAbierto(clave: string) {
    const nuevo = new Set(abiertos);
    if (nuevo.has(clave)) {
      nuevo.delete(clave);
    } else {
      nuevo.add(clave);
    }
    setAbiertos(nuevo);
  }

  // Un clic en cualquier parte de la fila tilda o destilda al cliente.
  function filaCliente(c: Cliente) {
    const elegido = seleccionados.has(c.id);
    return (
      <tr
        key={c.id}
        onClick={c.email ? () => alternarUno(c.id) : undefined}
        className={
          c.email
            ? `cursor-pointer select-none ${elegido ? "bg-blue-50 hover:bg-blue-100" : "hover:bg-gray-50"}`
            : "opacity-40"
        }
      >
        <td className="px-2 py-2 sm:py-1.5">
          <input
            type="checkbox"
            aria-label={`${c.nombre} ${c.apellido}`}
            checked={elegido}
            disabled={!c.email}
            // El clic en el cuadro no llega a la fila: si no, se tildaría y destildaría a la vez.
            onClick={(e) => e.stopPropagation()}
            onChange={() => alternarUno(c.id)}
            className="block h-3.5 w-3.5"
          />
        </td>
        <td className="break-words px-2 py-2 text-gray-800 sm:py-1.5">
          {c.nombre} {c.apellido}
        </td>
        <td className="break-all px-2 py-2 text-gray-500 sm:py-1.5">{c.email || "—"}</td>
      </tr>
    );
  }

  function filaGrupo(g: Grupo) {
    const abierto = abiertos.has(g.clave);
    const elegibles = g.clientes.filter((c) => c.email);
    const elegidos = elegibles.filter((c) => seleccionados.has(c.id)).length;
    return (
      <tr className="bg-gray-100">
        <td className="p-0">
          {elegibles.length > 0 && (
            <label className="flex cursor-pointer px-2 py-2.5">
              <input
                type="checkbox"
                aria-label={`Seleccionar ${g.titulo}`}
                checked={elegidos === elegibles.length}
                ref={(el) => {
                  if (el) el.indeterminate = elegidos > 0 && elegidos < elegibles.length;
                }}
                onChange={() => alternarVarios(elegibles)}
                className="h-3.5 w-3.5"
              />
            </label>
          )}
        </td>
        <td colSpan={2} className="p-0">
          <button
            type="button"
            onClick={() => alternarAbierto(g.clave)}
            aria-expanded={abierto}
            className="flex w-full items-center gap-2 px-2 py-2 text-left hover:bg-gray-200"
          >
            <span className="flex h-4 w-4 flex-none items-center justify-center rounded-sm border border-gray-400 bg-white font-mono leading-none text-gray-600">
              {abierto ? "−" : "+"}
            </span>
            <span className="flex-none font-semibold text-gray-800">{g.titulo}</span>
            {/* w-0 + flex-1: el texto se recorta en vez de ensanchar la tabla. */}
            <span className="w-0 flex-1 truncate text-gray-500">
              {g.clientes[0].nombre} … {g.clientes[g.clientes.length - 1].nombre}
            </span>
            <span className={`flex-none ${elegidos > 0 ? "font-semibold text-blue-700" : "text-gray-500"}`}>
              {elegibles.length > 0 ? `${elegidos}/${elegibles.length}` : g.clientes.length}
            </span>
          </button>
        </td>
      </tr>
    );
  }

  return (
    <div className="flex w-full flex-col gap-3 rounded-xl border border-gray-200 bg-white p-4 sm:h-full sm:w-96 sm:flex-none">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-gray-900">Destinatarios</p>
        {!buscando && grupos.length > 0 && (
          <button
            type="button"
            onClick={() => setAbiertos(todosAbiertos ? new Set() : new Set(grupos.map((g) => g.clave)))}
            className="text-xs font-medium text-blue-600 hover:underline"
          >
            {todosAbiertos ? "Contraer todos" : "Expandir todos"}
          </button>
        )}
      </div>
      <input
        value={busqueda}
        onChange={(e) => setBusqueda(e.target.value)}
        placeholder="Buscar por nombre de cliente..."
        className="rounded-md border border-gray-300 px-3 py-2 text-sm"
      />
      <div className="max-h-72 overflow-y-auto rounded-md border border-gray-200 sm:max-h-none sm:min-h-0 sm:flex-1">
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-gray-50 text-left text-gray-500">
            <tr className="border-b border-gray-200">
              <th className="w-8 px-2 py-2">
                <input
                  type="checkbox"
                  aria-label="Seleccionar todos"
                  checked={todosSeleccionados}
                  onChange={() => alternarVarios(seleccionables)}
                  className="block h-3.5 w-3.5"
                />
              </th>
              <th className="px-2 py-2 font-semibold">Cliente</th>
              <th className="px-2 py-2 font-semibold">Email</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {filtrados.length === 0 && (
              <tr>
                <td colSpan={3} className="px-2 py-4 text-center text-gray-400">
                  {busqueda
                    ? "No se encontraron clientes para esa búsqueda."
                    : "Todavía no hay clientes cargados."}
                </td>
              </tr>
            )}
            {/* Al buscar se muestran los resultados sueltos, sin agrupar. */}
            {buscando
              ? filtrados.map(filaCliente)
              : grupos.map((g) => (
                  <Fragment key={g.clave}>
                    {filaGrupo(g)}
                    {abiertos.has(g.clave) && g.clientes.map(filaCliente)}
                  </Fragment>
                ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
