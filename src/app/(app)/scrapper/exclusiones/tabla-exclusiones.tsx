"use client";

import { useMemo, useState } from "react";
import { marcarExclusionScrapper } from "./actions";

export type ProductoCatalogoHym = {
  id: number;
  codigo: string; // código HYM tal cual viene (con el cero adelante)
  nombre: string;
  tamanio: string | null;
  skuInterno: string | null;
  activo: boolean; // false: ya no viene en el CSV de HYM (se muestra solo si está tildado)
  excluido: boolean;
  fija: boolean; // regla fija del código: tildada y sin poder cambiarse
};

// Sin tildes ni mayúsculas, para que "pate" encuentre "Paté".
const normalizar = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

export function TablaExclusiones({ productos }: { productos: ProductoCatalogoHym[] }) {
  const [busqueda, setBusqueda] = useState("");
  const [soloExcluidos, setSoloExcluidos] = useState(false);
  // Cambios ya guardados o en curso (por id), encima de lo que vino del servidor.
  const [marcas, setMarcas] = useState<Record<number, boolean>>({});
  const [guardando, setGuardando] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const excluidoDe = (p: ProductoCatalogoHym) => marcas[p.id] ?? p.excluido;
  const totalExcluidos = productos.filter(excluidoDe).length;

  const visibles = useMemo(() => {
    const palabras = normalizar(busqueda).split(/\s+/).filter(Boolean);
    return productos.filter((p) => {
      if (soloExcluidos && !(marcas[p.id] ?? p.excluido)) return false;
      if (!palabras.length) return true;
      const texto = normalizar([p.nombre, p.tamanio, p.codigo, p.skuInterno].filter(Boolean).join(" "));
      return palabras.every((w) => texto.includes(w));
    });
  }, [productos, busqueda, soloExcluidos, marcas]);

  async function alternar(p: ProductoCatalogoHym) {
    if (p.fija || guardando.has(p.id)) return;
    const nuevo = !excluidoDe(p);
    setError(null);
    setMarcas((m) => ({ ...m, [p.id]: nuevo }));
    setGuardando((g) => new Set(g).add(p.id));
    try {
      await marcarExclusionScrapper(p.id, nuevo);
    } catch (e) {
      setMarcas((m) => ({ ...m, [p.id]: !nuevo }));
      setError(`${p.nombre}: ${e instanceof Error ? e.message : "no se pudo guardar"}`);
    } finally {
      setGuardando((g) => {
        const sig = new Set(g);
        sig.delete(p.id);
        return sig;
      });
    }
  }

  return (
    <div className="space-y-3">
      <div className="space-y-2 rounded-xl border border-gray-200 bg-white p-3">
        <input
          type="search"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="Buscar por nombre, tamaño, código HYM o SKU…"
          aria-label="Buscar productos"
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-orange-400 focus:outline-none"
        />
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-gray-600">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={soloExcluidos} onChange={(e) => setSoloExcluidos(e.target.checked)} />
            Ver solo los excluidos
          </label>
          <span>
            {visibles.length} de {productos.length} productos · <b>{totalExcluidos}</b> excluidos
          </span>
        </div>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs text-gray-500">
            <tr>
              <th className="w-16 px-3 py-2 text-center">Excluir</th>
              <th className="hidden px-3 py-2 sm:table-cell">Código HYM</th>
              <th className="px-3 py-2">Producto</th>
              <th className="hidden px-3 py-2 sm:table-cell">Tamaño</th>
              <th className="hidden px-3 py-2 sm:table-cell">SKU interno</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {visibles.map((p) => {
              const excluido = excluidoDe(p);
              return (
                <tr key={p.id} className={excluido ? "bg-orange-50" : undefined}>
                  <td className="px-3 py-2 text-center">
                    <input
                      type="checkbox"
                      className="h-4 w-4 cursor-pointer accent-orange-500 disabled:cursor-not-allowed"
                      checked={excluido}
                      disabled={p.fija || guardando.has(p.id)}
                      onChange={() => alternar(p)}
                      aria-label={`Excluir ${p.nombre}`}
                      title={p.fija ? "Exclusión fija: el SKU está mal asignado en Tiendanube" : undefined}
                    />
                  </td>
                  <td className="hidden px-3 py-2 font-mono text-xs text-gray-600 sm:table-cell">{p.codigo}</td>
                  <td className="px-3 py-2">
                    <span className="text-gray-900">{p.nombre}</span>
                    {p.fija && (
                      <span className="ml-2 rounded-full bg-gray-200 px-2 py-0.5 text-xs text-gray-600">fija</span>
                    )}
                    {!p.activo && (
                      <span className="ml-2 rounded-full bg-gray-200 px-2 py-0.5 text-xs text-gray-600">
                        ya no está en HYM
                      </span>
                    )}
                    {/* En el celular, los datos de las columnas ocultas van debajo del nombre. */}
                    <span className="block text-xs text-gray-500 sm:hidden">
                      {[p.tamanio, `HYM ${p.codigo}`, p.skuInterno].filter(Boolean).join(" · ")}
                    </span>
                  </td>
                  <td className="hidden px-3 py-2 text-gray-600 sm:table-cell">{p.tamanio ?? "—"}</td>
                  <td className="hidden px-3 py-2 text-gray-600 sm:table-cell">{p.skuInterno ?? "—"}</td>
                </tr>
              );
            })}
            {visibles.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-gray-500">
                  No hay productos que coincidan con la búsqueda.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
