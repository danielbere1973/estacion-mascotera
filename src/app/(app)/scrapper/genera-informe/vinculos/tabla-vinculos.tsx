"use client";

import { useMemo, useState, useTransition } from "react";
import { eliminarVinculo, guardarVinculo, type DatosVinculo } from "../actions";

type Vinculo = DatosVinculo & { id: number };

const VACIO: DatosVinculo = {
  skuInterno: "",
  segmento: "Perro",
  marca: "",
  producto: "",
  presentacion: "",
  urlPuppis: "",
  urlMisPichos: "",
  urlMercadoLibre: "",
  activo: true,
};

const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Mientras Mercado Libre no esté conectado, su columna y su campo quedan en gris y sin clic.
export function TablaVinculos({ vinculos, mlConectado }: { vinculos: Vinculo[]; mlConectado: boolean }) {
  const [busqueda, setBusqueda] = useState("");
  const [soloIncompletos, setSoloIncompletos] = useState(false);
  const [editando, setEditando] = useState<DatosVinculo | null>(null);

  const filtrados = useMemo(() => {
    const q = sinAcentos(busqueda.trim());
    return vinculos.filter((v) => {
      if (soloIncompletos && v.skuInterno && v.urlPuppis && v.urlMisPichos && (v.urlMercadoLibre || !mlConectado)) return false;
      return !q || sinAcentos(`${v.skuInterno} ${v.marca} ${v.producto} ${v.presentacion}`).includes(q);
    });
  }, [vinculos, busqueda, soloIncompletos, mlConectado]);

  const conLink = (k: "urlPuppis" | "urlMisPichos" | "urlMercadoLibre") => vinculos.filter((v) => v[k]).length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="Buscar por SKU, marca o producto…"
          className="w-full rounded-md border border-gray-300 px-3 py-1.5 text-sm sm:w-80"
        />
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={soloIncompletos} onChange={(e) => setSoloIncompletos(e.target.checked)} />
          Ver solo los incompletos
        </label>
        <button
          type="button"
          onClick={() => setEditando({ ...VACIO })}
          className="rounded-md bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-700 sm:ml-auto"
        >
          + Agregar
        </button>
      </div>
      <p className="text-xs text-gray-500">
        {vinculos.length} vínculos · Puppis {conLink("urlPuppis")} · Mis Pichos {conLink("urlMisPichos")} · Mercado Libre{" "}
        {conLink("urlMercadoLibre")}
        {!mlConectado && " (Mercado Libre pendiente de habilitación)"}
      </p>

      {editando && <FormVinculo inicial={editando} mlConectado={mlConectado} onCerrar={() => setEditando(null)} />}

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
              <th className="px-3 py-2"></th>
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
                <td className="px-3 py-1.5 text-right">
                  <button type="button" onClick={() => setEditando({ ...v })} className="text-blue-700 hover:underline">
                    Editar
                  </button>
                </td>
              </tr>
            ))}
            {!filtrados.length && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-gray-500">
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

function FormVinculo({ inicial, mlConectado, onCerrar }: { inicial: DatosVinculo; mlConectado: boolean; onCerrar: () => void }) {
  const [d, setD] = useState(inicial);
  const [error, setError] = useState<string | null>(null);
  const [pendiente, iniciar] = useTransition();
  const campo = (k: keyof DatosVinculo) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setD({ ...d, [k]: e.target.value });

  const guardar = () =>
    iniciar(async () => {
      try {
        setError(null);
        await guardarVinculo(d);
        onCerrar();
      } catch (e) {
        setError(e instanceof Error ? e.message : "No se pudo guardar.");
      }
    });
  const eliminar = () => {
    if (!d.id || !window.confirm(`¿Eliminar el vínculo de ${d.marca} ${d.producto} ${d.presentacion}? No se puede deshacer.`)) return;
    iniciar(async () => {
      try {
        await eliminarVinculo(d.id!);
        onCerrar();
      } catch (e) {
        setError(e instanceof Error ? e.message : "No se pudo eliminar.");
      }
    });
  };

  const entrada = "w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm";
  return (
    <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-3">
      <p className="text-sm font-semibold text-gray-900">{d.id ? "Editar vínculo" : "Nuevo vínculo"}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <label className="text-xs text-gray-600">
          SKU Tiendanube
          <input className={entrada} value={d.skuInterno} onChange={campo("skuInterno")} />
        </label>
        <label className="text-xs text-gray-600">
          Segmento
          <select className={entrada} value={d.segmento} onChange={campo("segmento")}>
            {["Perro", "Gato", "Veterinario", "Higiene", "Snacks", "Otros"].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-gray-600">
          Marca
          <input className={entrada} value={d.marca} onChange={campo("marca")} />
        </label>
        <label className="col-span-2 text-xs text-gray-600 sm:col-span-1">
          Producto
          <input className={entrada} value={d.producto} onChange={campo("producto")} />
        </label>
        <label className="text-xs text-gray-600">
          Presentación
          <input className={entrada} value={d.presentacion} onChange={campo("presentacion")} placeholder="7,5 kg" />
        </label>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="text-xs text-gray-600">
          Link Puppis (…/p?skuId=…)
          <input className={entrada} value={d.urlPuppis} onChange={campo("urlPuppis")} />
        </label>
        <label className="text-xs text-gray-600">
          Link Mis Pichos (…?talle=…)
          <input className={entrada} value={d.urlMisPichos} onChange={campo("urlMisPichos")} />
        </label>
        <label className={`text-xs ${mlConectado ? "text-gray-600" : "text-gray-400"}`}>
          Link Mercado Libre (…/p/MLA…){!mlConectado && " · pendiente"}
          <input
            className={`${entrada} disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-400`}
            value={d.urlMercadoLibre}
            onChange={campo("urlMercadoLibre")}
            disabled={!mlConectado}
          />
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm text-gray-700">
        <input type="checkbox" checked={d.activo} onChange={(e) => setD({ ...d, activo: e.target.checked })} />
        Incluir en el informe
      </label>
      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={pendiente} onClick={guardar} className="rounded-md bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
          {pendiente ? "Guardando…" : "Guardar"}
        </button>
        <button type="button" disabled={pendiente} onClick={onCerrar} className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50">
          Cancelar
        </button>
        {d.id && (
          <button type="button" disabled={pendiente} onClick={eliminar} className="rounded-md px-3 py-1.5 text-sm text-red-700 hover:bg-red-100 sm:ml-auto">
            Eliminar
          </button>
        )}
      </div>
    </div>
  );
}
