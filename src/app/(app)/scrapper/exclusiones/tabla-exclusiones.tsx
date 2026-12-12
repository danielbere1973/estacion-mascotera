"use client";

import { useEffect, useMemo, useState } from "react";
import type { ComprarEn } from "@prisma/client";
import {
  fijarComprarEnExclusionScrapper,
  fijarHastaExclusionScrapper,
  marcarExclusionScrapper,
  preciosPublicadosPorSku,
  type PrecioPublicado,
} from "./actions";

const pesos = (n: number) => `$ ${n.toLocaleString("es-AR", { maximumFractionDigits: 0 })}`;

export type ProductoCatalogoHym = {
  id: number;
  codigo: string; // código HYM tal cual viene (con el cero adelante)
  nombre: string;
  tamanio: string | null;
  skuInterno: string | null;
  activo: boolean; // false: ya no viene en el CSV de HYM (se muestra solo si está tildado)
  excluido: boolean;
  hasta: string | null; // último día de la exclusión ("aaaa-mm-dd"); null = sin fecha (no excluido o recién tildado)
  fechaExcluido: string | null; // ISO: última vez que se tildó (no se edita; se conserva al destildar)
  comprarEn: ComprarEn | null; // columna "Comprar en" (se conserva al destildar)
};

const OPCIONES_COMPRAR_EN: { valor: ComprarEn; texto: string }[] = [
  { valor: "HYM", texto: "HyM" },
  { valor: "KF", texto: "KF" },
  { valor: "OTRO", texto: "Otro" },
];

// Columna "Comprar en": combo con HyM, KF u Otro (o sin elegir). Se guarda al cambiarlo.
function CeldaComprarEn({
  nombre,
  comprarEn,
  deshabilitada,
  onGuardar,
}: {
  nombre: string;
  comprarEn: ComprarEn | null;
  deshabilitada: boolean;
  onGuardar: (comprarEn: ComprarEn | null) => void;
}) {
  return (
    <select
      value={comprarEn ?? ""}
      disabled={deshabilitada}
      onChange={(e) => onGuardar((e.target.value || null) as ComprarEn | null)}
      aria-label={`Comprar ${nombre} en`}
      className={`rounded-md border px-1.5 py-1 text-xs disabled:opacity-50 ${
        comprarEn ? "border-orange-300 text-gray-900" : "border-gray-200 text-gray-400"
      }`}
    >
      <option value="">—</option>
      {OPCIONES_COMPRAR_EN.map((o) => (
        <option key={o.valor} value={o.valor}>
          {o.texto}
        </option>
      ))}
    </select>
  );
}

const formatoFecha = new Intl.DateTimeFormat("es-AR", {
  timeZone: "America/Argentina/Buenos_Aires",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});
const fechaCorta = (iso: string | null) => (iso ? formatoFecha.format(new Date(iso)) : null);

// Sin tildes ni mayúsculas, para que "pate" encuentre "Paté".
const normalizar = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

// Columna "Hasta": último día de la exclusión (obligatorio). La fecha se guarda apenas queda
// completa (y no es anterior a hoy); si se deja a medio escribir, vuelve a la guardada.
// Recién tildado (sin fecha), la exclusión no se guarda hasta que se elige el día.
function CeldaHasta({
  nombre,
  hasta,
  hoy,
  deshabilitada,
  onGuardar,
}: {
  nombre: string;
  hasta: string | null;
  hoy: string;
  deshabilitada: boolean;
  onGuardar: (hasta: string) => void;
}) {
  const [borrador, setBorrador] = useState<string | null>(null);
  const valor = borrador ?? hasta ?? "";
  const falta = hasta === null;

  return (
    <div className="space-y-0.5">
      <input
        type="date"
        value={valor}
        min={hoy}
        disabled={deshabilitada}
        onChange={(e) => {
          const v = e.target.value;
          setBorrador(v);
          if (v && v >= hoy && v !== hasta) {
            setBorrador(null);
            onGuardar(v);
          }
        }}
        onBlur={() => setBorrador(null)}
        required
        aria-invalid={falta}
        aria-label={`Exclusión de ${nombre} hasta el día`}
        className={`w-[8.5rem] rounded-md border px-1.5 py-1 text-xs disabled:opacity-50 ${
          falta ? "border-red-500 bg-red-50 text-gray-500 ring-1 ring-red-400" : "border-orange-300 text-gray-900"
        }`}
      />
      {falta && <p className="text-xs font-medium text-red-600">Elegí la fecha Hasta para excluirlo</p>}
    </div>
  );
}

export function TablaExclusiones({ productos, hoy }: { productos: ProductoCatalogoHym[]; hoy: string }) {
  const [busqueda, setBusqueda] = useState("");
  const [soloExcluidos, setSoloExcluidos] = useState(false);
  // Cambios ya guardados o en curso (por id), encima de lo que vino del servidor.
  const [marcas, setMarcas] = useState<Record<number, boolean>>({});
  const [hastas, setHastas] = useState<Record<number, string | null>>({});
  // "Fecha Excluído" de los que se tildan en esta pantalla (el servidor guarda la misma).
  const [fechas, setFechas] = useState<Record<number, string | null>>({});
  const [comprasEn, setComprasEn] = useState<Record<number, ComprarEn | null>>({});
  // Tildados en esta pantalla que todavía no tienen fecha "Hasta": no se guardan hasta elegirla.
  const [pendientes, setPendientes] = useState<Set<number>>(new Set());
  const [guardando, setGuardando] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  // "Precio hoy publicado" por SKU interno (null mientras se lee Tiendanube).
  const [precios, setPrecios] = useState<Record<string, PrecioPublicado> | null>(null);
  const [errorPrecios, setErrorPrecios] = useState<string | null>(null);

  useEffect(() => {
    preciosPublicadosPorSku()
      .then(setPrecios)
      .catch((e) => {
        setPrecios({});
        setErrorPrecios(e instanceof Error ? e.message : "No se pudieron leer los precios de Tiendanube.");
      });
  }, []);

  const excluidoDe = (p: ProductoCatalogoHym) => marcas[p.id] ?? p.excluido;
  const totalExcluidos = productos.filter(excluidoDe).length;

  const visibles = useMemo(() => {
    const palabras = normalizar(busqueda).split(/\s+/).filter(Boolean);
    return productos.filter((p) => {
      if (soloExcluidos && !(marcas[p.id] ?? p.excluido) && !pendientes.has(p.id)) return false;
      if (!palabras.length) return true;
      const texto = normalizar([p.nombre, p.tamanio, p.codigo, p.skuInterno].filter(Boolean).join(" "));
      return palabras.every((w) => texto.includes(w));
    });
  }, [productos, busqueda, soloExcluidos, marcas, pendientes]);

  const quitarPendiente = (id: number) =>
    setPendientes((s) => {
      const sig = new Set(s);
      sig.delete(id);
      return sig;
    });

  const hastaDe = (p: ProductoCatalogoHym) => (p.id in hastas ? hastas[p.id] : p.hasta);
  const fechaExcluidoDe = (p: ProductoCatalogoHym) => (p.id in fechas ? fechas[p.id] : p.fechaExcluido);
  const comprarEnDe = (p: ProductoCatalogoHym) => (p.id in comprasEn ? comprasEn[p.id] : p.comprarEn);

  // Guarda un cambio con la UI optimista: si falla, vuelve atrás y muestra el error.
  async function guardar(p: ProductoCatalogoHym, aplicar: () => void, deshacer: () => void, accion: () => Promise<void>) {
    if (guardando.has(p.id)) return;
    setError(null);
    aplicar();
    setGuardando((g) => new Set(g).add(p.id));
    try {
      await accion();
    } catch (e) {
      deshacer();
      setError(`${p.nombre}: ${e instanceof Error ? e.message : "no se pudo guardar"}`);
    } finally {
      setGuardando((g) => {
        const sig = new Set(g);
        sig.delete(p.id);
        return sig;
      });
    }
  }

  // Tildar no guarda nada: la fila queda pendiente hasta que se elige la fecha "Hasta"
  // (obligatoria). Destildar una pendiente la descarta; destildar una guardada la guarda.
  function alternar(p: ProductoCatalogoHym) {
    if (pendientes.has(p.id)) return quitarPendiente(p.id);
    if (!excluidoDe(p)) {
      setError(null);
      setPendientes((s) => new Set(s).add(p.id));
      return;
    }
    const hastaAnterior = hastaDe(p);
    return guardar(
      p,
      () => {
        setMarcas((m) => ({ ...m, [p.id]: false }));
        setHastas((h) => ({ ...h, [p.id]: null }));
      },
      () => {
        setMarcas((m) => ({ ...m, [p.id]: true }));
        setHastas((h) => ({ ...h, [p.id]: hastaAnterior }));
      },
      () => marcarExclusionScrapper(p.id, false),
    );
  }

  // Elegida la fecha de una fila pendiente, se guarda la exclusión. "Fecha Excluído" pasa a hoy.
  function excluirHasta(p: ProductoCatalogoHym, hasta: string) {
    const fechaAnterior = fechaExcluidoDe(p);
    return guardar(
      p,
      () => {
        quitarPendiente(p.id);
        setMarcas((m) => ({ ...m, [p.id]: true }));
        setHastas((h) => ({ ...h, [p.id]: hasta }));
        setFechas((f) => ({ ...f, [p.id]: new Date().toISOString() }));
      },
      () => {
        setPendientes((s) => new Set(s).add(p.id));
        setMarcas((m) => ({ ...m, [p.id]: false }));
        setHastas((h) => ({ ...h, [p.id]: null }));
        setFechas((f) => ({ ...f, [p.id]: fechaAnterior }));
      },
      () => marcarExclusionScrapper(p.id, true, hasta),
    );
  }

  function cambiarHasta(p: ProductoCatalogoHym, hasta: string) {
    if (pendientes.has(p.id)) return excluirHasta(p, hasta);
    const anterior = hastaDe(p);
    return guardar(
      p,
      () => setHastas((h) => ({ ...h, [p.id]: hasta })),
      () => setHastas((h) => ({ ...h, [p.id]: anterior })),
      () => fijarHastaExclusionScrapper(p.id, hasta),
    );
  }

  function cambiarComprarEn(p: ProductoCatalogoHym, comprarEn: ComprarEn | null) {
    const anterior = comprarEnDe(p);
    return guardar(
      p,
      () => setComprasEn((c) => ({ ...c, [p.id]: comprarEn })),
      () => setComprasEn((c) => ({ ...c, [p.id]: anterior })),
      () => fijarComprarEnExclusionScrapper(p.id, comprarEn),
    );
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
      {errorPrecios && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">Precio hoy publicado: {errorPrecios}</p>
      )}

      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs text-gray-500">
            <tr>
              <th className="w-16 px-3 py-2 text-center">Excluir</th>
              <th className="hidden px-3 py-2 sm:table-cell">SKU interno</th>
              <th className="hidden px-3 py-2 sm:table-cell">Código HYM</th>
              <th className="px-3 py-2">Producto</th>
              <th className="hidden px-3 py-2 sm:table-cell">Tamaño</th>
              <th
                className="hidden whitespace-nowrap px-3 py-2 text-right sm:table-cell"
                title="Precio que se ve hoy en la tienda (el promocional si está en oferta)"
              >
                Precio hoy publicado
              </th>
              <th className="px-3 py-2">Hasta</th>
              <th className="hidden whitespace-nowrap px-3 py-2 sm:table-cell" title="Última vez que se excluyó el producto">
                Fecha Excluído
              </th>
              <th className="hidden whitespace-nowrap px-3 py-2 sm:table-cell" title="Dónde conviene comprar el producto excluido">
                Comprar en
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {visibles.map((p, i) => {
              const pendiente = pendientes.has(p.id); // tildado sin fecha "Hasta" (todavía no se guardó)
              const excluido = excluidoDe(p) || pendiente;
              const fechaExcluido = fechaCorta(fechaExcluidoDe(p));
              const publicado = p.skuInterno && precios ? precios[p.skuInterno.toUpperCase()] ?? null : null;
              const textoPublicado = publicado ? `${pesos(publicado.precio)}${publicado.oferta ? " (oferta)" : ""}` : null;
              return (
                // Filas intercaladas blanco / gris; las excluidas van en naranja.
                <tr key={p.id} className={excluido ? "bg-orange-50" : i % 2 === 1 ? "bg-gray-100" : "bg-white"}>
                  <td className="px-3 py-2 text-center">
                    <input
                      type="checkbox"
                      className="h-4 w-4 cursor-pointer accent-orange-500 disabled:cursor-not-allowed"
                      checked={excluido}
                      disabled={guardando.has(p.id)}
                      onChange={() => alternar(p)}
                      aria-label={`Excluir ${p.nombre}`}
                    />
                  </td>
                  <td className="hidden px-3 py-2 text-gray-600 sm:table-cell">{p.skuInterno ?? "—"}</td>
                  <td className="hidden px-3 py-2 font-mono text-xs text-gray-600 sm:table-cell">{p.codigo}</td>
                  <td className="px-3 py-2">
                    <span className="text-gray-900">{p.nombre}</span>
                    {!p.activo && (
                      <span className="ml-2 rounded-full bg-gray-200 px-2 py-0.5 text-xs text-gray-600">
                        ya no está en HYM
                      </span>
                    )}
                    {/* En el celular, los datos de las columnas ocultas van debajo del nombre. */}
                    <span className="block text-xs text-gray-500 sm:hidden">
                      {[
                        p.skuInterno,
                        `HYM ${p.codigo}`,
                        p.tamanio,
                        textoPublicado && `Publicado ${textoPublicado}`,
                        fechaExcluido && `Excluído ${fechaExcluido}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </td>
                  <td className="hidden px-3 py-2 text-gray-600 sm:table-cell">{p.tamanio ?? "—"}</td>
                  <td className="hidden whitespace-nowrap px-3 py-2 text-right tabular-nums text-gray-800 sm:table-cell">
                    {precios === null ? (
                      <span className="text-gray-300">…</span>
                    ) : publicado ? (
                      <>
                        {pesos(publicado.precio)}
                        {publicado.oferta && <span className="block text-xs text-gray-400">oferta</span>}
                      </>
                    ) : (
                      <span
                        className="text-gray-400"
                        title={p.skuInterno ? "Ese SKU no está publicado en Tiendanube" : "Sin SKU interno"}
                      >
                        —
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {excluido ? (
                      <div className="space-y-1">
                        <CeldaHasta
                          nombre={p.nombre}
                          hasta={pendiente ? null : hastaDe(p)}
                          hoy={hoy}
                          deshabilitada={guardando.has(p.id)}
                          onGuardar={(h) => cambiarHasta(p, h)}
                        />
                        {/* En el celular, "Comprar en" va debajo de "Hasta". */}
                        <label className="flex items-center gap-1 text-xs text-gray-500 sm:hidden">
                          Comprar en
                          <CeldaComprarEn
                            nombre={p.nombre}
                            comprarEn={comprarEnDe(p)}
                            deshabilitada={guardando.has(p.id) || pendiente}
                            onGuardar={(c) => cambiarComprarEn(p, c)}
                          />
                        </label>
                      </div>
                    ) : (
                      <span className="text-gray-400">—</span>
                    )}
                  </td>
                  <td className="hidden whitespace-nowrap px-3 py-2 tabular-nums text-gray-600 sm:table-cell">
                    {fechaExcluido ?? <span className="text-gray-400">—</span>}
                  </td>
                  <td className="hidden px-3 py-2 sm:table-cell">
                    {excluido ? (
                      <CeldaComprarEn
                        nombre={p.nombre}
                        comprarEn={comprarEnDe(p)}
                        deshabilitada={guardando.has(p.id) || pendiente}
                        onGuardar={(c) => cambiarComprarEn(p, c)}
                      />
                    ) : (
                      <span className="text-gray-400">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
            {visibles.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-6 text-center text-gray-500">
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
