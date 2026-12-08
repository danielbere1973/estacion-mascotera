"use client";

import { useMemo, useState } from "react";

export type Vinculo = {
  id: number;
  skuInterno: string;
  marca: string;
  producto: string;
  presentacion: string;
  urlPuppis: string;
  urlMisPichos: string;
  urlMercadoLibre: string;
  activo: boolean;
};

const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Lista de solo consulta. Mientras Mercado Libre no esté conectado, su columna queda en gris.
export function TablaVinculos({ vinculos, mlConectado }: { vinculos: Vinculo[]; mlConectado: boolean }) {
  const [busqueda, setBusqueda] = useState("");

  const filtrados = useMemo(() => {
    const q = sinAcentos(busqueda.trim());
    return q ? vinculos.filter((v) => sinAcentos(`${v.skuInterno} ${v.marca} ${v.producto} ${v.presentacion}`).includes(q)) : vinculos;
  }, [vinculos, busqueda]);

  const conLink = (k: "urlPuppis" | "urlMisPichos" | "urlMercadoLibre") => vinculos.filter((v) => v[k]).length;

  return (
    <div className="space-y-3">
      <input
        type="search"
        value={busqueda}
        onChange={(e) => setBusqueda(e.target.value)}
        placeholder="Buscar por SKU, marca o producto…"
        className="w-full rounded-md border border-gray-300 px-3 py-1.5 text-sm sm:w-80"
      />
      <p className="text-xs text-gray-500">
        {vinculos.length} vínculos · Puppis {conLink("urlPuppis")} · Mis Pichos {conLink("urlMisPichos")} · Mercado Libre{" "}
        {conLink("urlMercadoLibre")}
        {!mlConectado && " (Mercado Libre pendiente de habilitación)"}
      </p>

      <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs text-gray-600">
            <tr>
              <th className="px-3 py-2">SKU</th>
              <th className="px-3 py-2">Producto</th>
              <th className="px-3 py-2">Present.</th>
              <th className="px-3 py-2 text-center">Puppis</th>
              <th className="px-3 py-2 text-center">Mis Pichos</th>
              <th className={`px-3 py-2 text-center ${mlConectado ? "" : "text-gray-300"}`}>ML</th>
            </tr>
          </thead>
          <tbody>
            {filtrados.map((v, i) => (
              <tr key={v.id} className={`${!v.activo ? "text-gray-400" : ""} ${i % 2 === 1 ? "bg-gray-100" : "bg-white"}`}>
                <td className={`px-3 py-1.5 font-mono text-xs ${v.skuInterno ? "" : "text-red-600"}`}>{v.skuInterno || "sin SKU"}</td>
                <td className="px-3 py-1.5">
                  {v.marca} {v.producto}
                  {!v.activo && <span className="ml-1 text-xs">(inactivo)</span>}
                </td>
                <td className="whitespace-nowrap px-3 py-1.5">{v.presentacion}</td>
                {(["urlPuppis", "urlMisPichos", "urlMercadoLibre"] as const).map((k) => (
                  <td key={k} className="px-3 py-1.5 text-center">
                    {k === "urlMercadoLibre" && !mlConectado ? (
                      <span className="text-gray-300">—</span>
                    ) : v[k] ? (
                      <a href={v[k]} target="_blank" rel="noopener noreferrer" className="text-blue-700 hover:underline">
                        ver
                      </a>
                    ) : (
                      <span className="text-gray-400">—</span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
            {!filtrados.length && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-gray-500">
                  No hay vínculos que coincidan.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
