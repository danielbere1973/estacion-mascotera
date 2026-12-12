"use client";

import { useMemo, useState, useTransition } from "react";
import type { VarianteConPrecioTN } from "@/lib/tiendanube";
import { candidatas, clavePresentacion, precioVisible, vincularFila, type Vinculo } from "@/lib/scrapper/vincular-tn";
import { impactarPreciosTiendanube, listarVariantesTiendanube, type ResultadoCambioTN } from "./actions";

export type FilaParaImpactar = {
  clave: number; // índice de la fila en la tabla
  sku: string | null;
  producto: string;
  presentacion: string;
  tuPrecio: number | null;
  precioNuevo: number | null;
  costo: number | null; // precio de costo del sistema (columna Mayorista)
  aplicarExclusion: boolean; // "Aplicar a Exclusiones": al publicar, tildarlo en Scrapper › Exclusiones
};

const bajoCosto = (f: FilaParaImpactar) => f.costo !== null && f.precioNuevo !== null && f.precioNuevo < f.costo;

const pesos = (n: number | null) =>
  n === null ? "—" : `$ ${n.toLocaleString("es-AR", { maximumFractionDigits: 0 })}`;

// Botón "Impactar cambios en TN": trae las variantes de la tienda, propone cuál corresponde a
// cada fila tildada y, después de revisar, publica el precio con descuento.
export function ImpactarTN({ filas }: { filas: FilaParaImpactar[] }) {
  const [variantes, setVariantes] = useState<VarianteConPrecioTN[] | null>(null);
  // Variante elegida por fila (clave → variantId; 0 = no impactar).
  const [elegidas, setElegidas] = useState<Record<number, number>>({});
  // Cómo se vinculó cada fila al abrir la revisión (por SKU o por nombre) y qué revisar.
  const [vinculos, setVinculos] = useState<Record<number, Vinculo>>({});
  const [resultados, setResultados] = useState<ResultadoCambioTN[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, startCarga] = useTransition();
  const [publicando, startPublicar] = useTransition();
  // "Aplicar a Exclusiones": último día de la exclusión (obligatorio si alguna fila la aplica).
  const [hastaExclusion, setHastaExclusion] = useState("");
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());

  const porId = useMemo(() => new Map((variantes ?? []).map((v) => [v.variantId, v])), [variantes]);

  function abrirRevision() {
    setError(null);
    setResultados(null);
    startCarga(async () => {
      try {
        const vs = await listarVariantesTiendanube();
        const propuestas: Record<number, number> = {};
        const vs2: Record<number, Vinculo> = {};
        for (const f of filas) {
          const vinculo = vincularFila(f, vs);
          vs2[f.clave] = vinculo;
          propuestas[f.clave] = vinculo.variante?.variantId ?? 0;
        }
        setVariantes(vs);
        setElegidas(propuestas);
        setVinculos(vs2);
      } catch (e) {
        setError(e instanceof Error ? e.message : "No se pudo leer Tiendanube.");
      }
    });
  }

  const aPublicar = filas
    .map((f) => ({ f, v: porId.get(elegidas[f.clave] ?? 0) }))
    .filter((x): x is { f: FilaParaImpactar; v: VarianteConPrecioTN } => !!x.v && x.f.precioNuevo !== null);

  const conExclusion = aPublicar.some(({ f }) => f.aplicarExclusion);
  const faltaHasta = conExclusion && !(hastaExclusion && hastaExclusion >= hoy);

  function publicar() {
    if (!aPublicar.length || faltaHasta) return;
    const debajo = aPublicar.filter(({ f }) => bajoCosto(f)).length;
    const avisoCosto = debajo
      ? `\n\n⚠ ${debajo === 1 ? "1 precio queda" : `${debajo} precios quedan`} DEBAJO DEL COSTO: se venderían a pérdida.`
      : "";
    const excluir = aPublicar.filter(({ f }) => f.aplicarExclusion).length;
    const avisoExclusion = excluir
      ? `\n\n${excluir === 1 ? "1 producto queda" : `${excluir} productos quedan`} tildado${excluir === 1 ? "" : "s"} en Exclusiones hasta el ${hastaExclusion.split("-").reverse().join("/")}: el scrapper diario de HYM no le${excluir === 1 ? "" : "s"} va a cambiar el precio.`
      : "";
    if (!window.confirm(`¿Publicar ${aPublicar.length} precios en Tiendanube? Se ven en la tienda al instante.${avisoCosto}${avisoExclusion}`)) return;
    setError(null);
    startPublicar(async () => {
      try {
        const r = await impactarPreciosTiendanube(
          aPublicar.map(({ f, v }) => ({
            productId: v.productId,
            variantId: v.variantId,
            precioNuevo: f.precioNuevo!,
            nombre: v.nombre,
            aplicarExclusion: f.aplicarExclusion,
          })),
          conExclusion ? hastaExclusion : null,
        );
        setResultados(r);
        setVariantes(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "No se pudo publicar.");
      }
    });
  }

  return (
    // "contents": sin caja propia, así la barra del botón puede quedar fija sobre toda la tarjeta del informe.
    <div className="contents">
      {/* Pegada abajo de la pantalla: el botón se ve sin bajar hasta el final de la tabla.
          -bottom-6 compensa el py-6 del <main> (sticky se pega al borde interno del padding). */}
      <div className="sticky -bottom-6 z-20 -mx-4 flex flex-wrap items-center justify-end gap-3 border-t border-gray-200 bg-white/95 px-4 py-3 backdrop-blur">
        {!filas.length && <p className="text-xs text-gray-400">Tildá los productos que querés cambiar.</p>}
        <button
          type="button"
          onClick={abrirRevision}
          disabled={!filas.length || cargando || publicando}
          className="w-full rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto"
        >
          {cargando ? "Buscando en Tiendanube…" : `Impactar cambios en TN${filas.length ? ` (${filas.length})` : ""}`}
        </button>
      </div>
      {error && <p className="mt-3 text-right text-sm text-red-600">{error}</p>}

      {variantes && (
        <div className="mt-3 space-y-3 rounded-lg border border-blue-200 bg-blue-50/40 p-3">
          <div>
            <h3 className="text-sm font-semibold text-gray-800">Revisá a qué producto de la tienda va cada precio</h3>
            <p className="text-xs text-gray-500">
              Con SKU en el informe, el producto se busca por SKU; sin SKU, por nombre y presentación (revisalo).
              Podés cambiarlo o elegir “No impactar”.
              Si el producto está en oferta, se cambia el precio promocional (el de lista queda tachado).
            </p>
          </div>
          <div className="max-h-[60dvh] overflow-auto rounded-md border border-gray-200 bg-white">
            <table className="min-w-full text-sm">
              <thead className="sticky top-0 z-10 bg-gray-50">
                <tr className="text-xs text-gray-600">
                  <th className="whitespace-nowrap px-3 py-2 text-left font-semibold">Producto del informe</th>
                  <th className="whitespace-nowrap px-3 py-2 text-left font-semibold">Producto en Tiendanube</th>
                  <th className="whitespace-nowrap px-3 py-2 text-right font-semibold">Precio hoy en TN</th>
                  <th className="whitespace-nowrap px-3 py-2 text-right font-semibold">Precio nuevo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filas.map((f) => {
                  const v = porId.get(elegidas[f.clave] ?? 0);
                  const opciones = opcionesPara(f, variantes);
                  const visible = v ? precioVisible(v) : null;
                  const cambio = v && f.tuPrecio !== null && visible !== f.tuPrecio;
                  const vinculo = vinculos[f.clave];
                  // El aviso vale para la propuesta original; si la cambiaron a mano, ya la revisaron.
                  const mostrarAviso = vinculo?.aviso && (elegidas[f.clave] ?? 0) === (vinculo.variante?.variantId ?? 0);
                  return (
                    <tr key={f.clave} className={v ? "" : "bg-gray-50 text-gray-400"}>
                      <td className="px-3 py-1.5">
                        <span className="whitespace-nowrap">
                          {f.sku && <span className="mr-1 font-mono text-xs text-gray-500">{f.sku}</span>}
                          {f.producto} <span className="text-gray-500">{f.presentacion}</span>
                        </span>
                        {f.aplicarExclusion && <span className="block text-xs text-orange-600">🚫 se aplica a Exclusiones</span>}
                        {vinculo?.metodo === "sku" && !mostrarAviso && (
                          <span className="block text-xs text-green-600">✓ por SKU</span>
                        )}
                        {mostrarAviso && <span className="block text-xs text-amber-600">⚠ {vinculo.aviso}</span>}
                      </td>
                      <td className="px-3 py-1.5">
                        <select
                          value={elegidas[f.clave] ?? 0}
                          onChange={(e) => setElegidas((prev) => ({ ...prev, [f.clave]: Number(e.target.value) }))}
                          className={`w-72 max-w-[70vw] rounded-md border px-2 py-1 text-xs ${v ? "border-gray-300 text-gray-800" : "border-amber-300 text-amber-700"}`}
                        >
                          <option value={0}>— No impactar —</option>
                          {opciones.map((o) => (
                            <option key={o.variantId} value={o.variantId}>
                              {o.nombre}
                              {o.sku ? ` [${o.sku}]` : ""}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">
                        {v ? (
                          <>
                            {pesos(visible)}
                            {v.precioPromocional !== null && <span className="ml-1 text-xs text-gray-400">(oferta)</span>}
                            {cambio && (
                              <span className="block text-xs text-amber-600">en el informe: {pesos(f.tuPrecio)}</span>
                            )}
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td
                        className={`whitespace-nowrap px-3 py-1.5 text-right font-medium tabular-nums ${bajoCosto(f) ? "text-red-600" : "text-green-700"}`}
                      >
                        {pesos(f.precioNuevo)}
                        {bajoCosto(f) && (
                          <span className="block text-xs font-semibold">⚠ debajo del costo ({pesos(f.costo)})</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {conExclusion && (
            <label className="flex flex-wrap items-center justify-end gap-2 text-sm text-gray-700">
              🚫 Excluir en Exclusiones hasta el
              <input
                type="date"
                value={hastaExclusion}
                min={hoy}
                required
                aria-invalid={faltaHasta}
                onChange={(e) => setHastaExclusion(e.target.value)}
                className={`rounded-md border px-2 py-1 text-sm ${
                  faltaHasta ? "border-red-500 bg-red-50 ring-1 ring-red-400" : "border-orange-300"
                }`}
              />
              {faltaHasta && <span className="text-xs font-medium text-red-600">obligatorio para publicar</span>}
            </label>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={() => setVariantes(null)}
              disabled={publicando}
              className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-40"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={publicar}
              disabled={!aPublicar.length || publicando || faltaHasta}
              className="rounded-md bg-green-600 px-4 py-2 text-sm font-semibold text-white hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {publicando ? "Publicando…" : `Publicar ${aPublicar.length} precios en Tiendanube`}
            </button>
          </div>
        </div>
      )}

      {resultados && (
        <div className="mt-3 space-y-1 rounded-lg border border-gray-200 bg-white p-3 text-sm">
          <p className="font-semibold text-gray-800">
            Publicados {resultados.filter((r) => r.ok).length} de {resultados.length}
          </p>
          {resultados.map((r) => (
            <p key={r.variantId} className={`text-xs ${r.ok ? "text-gray-600" : "text-red-600"}`}>
              {r.ok ? "✓" : "✗"} {r.nombre}: {r.detalle}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

// Opciones del selector: primero las del mismo SKU, después las candidatas por nombre
// (misma marca y presentación); si no hay ninguna, todas las variantes de la tienda.
function opcionesPara(f: FilaParaImpactar, variantes: VarianteConPrecioTN[]) {
  const ordenadas = candidatas(f.producto, f.presentacion, f.tuPrecio, variantes);
  const pres = clavePresentacion(f.presentacion);
  const mismaPresentacion = ordenadas.filter((v) => clavePresentacion(v.nombre).includes(pres));
  const porSku = f.sku ? variantes.filter((v) => v.sku?.toUpperCase() === f.sku) : [];
  const resto = mismaPresentacion.length ? mismaPresentacion : ordenadas;
  return [...porSku, ...resto.filter((v) => !porSku.includes(v))];
}
