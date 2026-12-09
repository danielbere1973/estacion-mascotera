"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { COLUMNAS_ALERTA, TITULO_ALERTA, type ResultadoAlerta } from "@/lib/scrapper/alerta-precios";
import { EXTENSIONES_ACEPTADAS, leerAlertaDeArchivo } from "@/lib/scrapper/leer-archivo";
import { ImpactarTN } from "./impactar-tn";
import { costosPorSku, registrarActividadInforme, type ActividadInforme } from "./actions";
import { BotonLogActividades } from "./log-actividades";

// Anota en el Log de Actividades sin frenar la pantalla (si falla, el informe sigue igual).
const anotar = (a: ActividadInforme) => {
  registrarActividadInforme(a).catch(() => {});
};

// Sin tildes ni mayúsculas, para que "pate" encuentre "Paté" (igual que en Exclusiones).
const normalizar = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

// Acepta undefined: un informe guardado en el navegador antes de las columnas de Google no las trae.
const pesos = (n: number | null | undefined) =>
  n === null || n === undefined ? "—" : `$ ${n.toLocaleString("es-AR", { maximumFractionDigits: 0 })}`;
const porcentaje = (n: number | null) =>
  n === null ? "—" : `${n > 0 ? "+" : ""}${n.toLocaleString("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

// Tu precio menos el porcentaje de "Arriba del mejor" (ej.: $ 44.070 con +32,8% → $ 29.615).
const precioConDescuento = (precio: number | null, arriba: number | null) =>
  precio === null || arriba === null ? null : Math.round(precio * (1 - arriba / 100));

// Ganancia sobre el costo, como el margen de Inventario: (precio − costo) / costo.
// Ej.: costo $ 33.900 y precio $ 29.615 → −12,6%.
const rentabilidadSobreCosto = (precio: number | null, costo: number | null) =>
  precio === null || costo === null || costo <= 0 ? null : ((precio - costo) / costo) * 100;

// El informe cargado (y lo tildado) se guarda en este navegador para que no se pierda al
// ir a otra pantalla; solo se borra con "Limpiar Informe" o al cargar otro archivo.
const CLAVE_STORAGE = "scrapper-analisis-informe";
type InformeGuardado = { archivo: string | null; resultado: ResultadoAlerta; tildadas: number[]; aExcluir: number[] };

function leerGuardado(): InformeGuardado | null {
  try {
    const g = JSON.parse(localStorage.getItem(CLAVE_STORAGE) ?? "null");
    return g && Array.isArray(g.resultado?.filas) && g.resultado.filas.length ? g : null;
  } catch {
    return null;
  }
}

// Se usa sin render en el servidor (ver alerta-precios-cliente.tsx): así puede arrancar
// directamente con el informe guardado en el navegador.
export function AlertaPrecios() {
  const [guardado] = useState(leerGuardado);
  const [archivo, setArchivo] = useState<string | null>(guardado?.archivo ?? null);
  const [resultado, setResultado] = useState<ResultadoAlerta | null>(guardado?.resultado ?? null);
  // Filas tildadas (por índice): son las que se publican con "Impactar cambios en TN".
  const [tildadas, setTildadas] = useState<Set<number>>(() => new Set(guardado?.tildadas));
  // "Aplicar a Exclusiones" (por índice, solo filas elegidas): al publicar el precio en TN,
  // el producto queda tildado en Scrapper › Exclusiones.
  const [aExcluir, setAExcluir] = useState<Set<number>>(() => new Set(guardado?.aExcluir));

  function alternar(i: number) {
    const quitar = tildadas.has(i);
    setTildadas((prev) => {
      const sig = new Set(prev);
      if (quitar) sig.delete(i);
      else sig.add(i);
      return sig;
    });
    // Si se deja de elegir la fila, tampoco se aplica a Exclusiones.
    if (quitar) {
      setAExcluir((prev) => {
        const sig = new Set(prev);
        sig.delete(i);
        return sig;
      });
    }
  }

  function alternarExclusion(i: number) {
    setAExcluir((prev) => {
      const sig = new Set(prev);
      if (sig.has(i)) sig.delete(i);
      else sig.add(i);
      return sig;
    });
  }
  const [error, setError] = useState<string | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  // Columna "Mayorista": precio de costo del sistema por SKU (null mientras se busca).
  const [costos, setCostos] = useState<Record<string, number> | null>(null);
  const [errorCostos, setErrorCostos] = useState<string | null>(null);
  const costoDe = (sku: string | null) => (sku && costos ? costos[sku.toUpperCase()] ?? null : null);
  const inputArchivo = useRef<HTMLInputElement>(null);
  const [busqueda, setBusqueda] = useState("");
  const [soloElegidos, setSoloElegidos] = useState(false);

  // Filas que se ven según el buscador; cada una conserva su índice original (es la clave de los tildes).
  const visibles = useMemo(() => {
    const palabras = normalizar(busqueda).split(/\s+/).filter(Boolean);
    return (resultado?.filas ?? []).flatMap((f, i) => {
      if (soloElegidos && !tildadas.has(i)) return [];
      const texto = normalizar([f.sku, f.producto, f.presentacion].filter(Boolean).join(" "));
      return palabras.every((w) => texto.includes(w)) ? [{ f, i }] : [];
    });
  }, [resultado, busqueda, soloElegidos, tildadas]);

  function cargarCostos(r: ResultadoAlerta) {
    costosPorSku(r.filas.flatMap((x) => (x.sku ? [x.sku] : [])))
      .then(setCostos)
      .catch((e) => {
        setCostos({});
        setErrorCostos(e instanceof Error ? e.message : "No se pudieron traer los costos.");
      });
  }

  // Al volver a la pantalla, recupera el informe guardado (los costos se vuelven a buscar).
  useEffect(() => {
    if (guardado) cargarCostos(guardado.resultado);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Copia lo que está en pantalla al navegador (mientras se lee un archivo nuevo, no se toca).
  useEffect(() => {
    if (leyendo) return;
    try {
      if (resultado) {
        const g: InformeGuardado = { archivo, resultado, tildadas: [...tildadas], aExcluir: [...aExcluir] };
        localStorage.setItem(CLAVE_STORAGE, JSON.stringify(g));
      } else {
        localStorage.removeItem(CLAVE_STORAGE);
      }
    } catch {}
  }, [leyendo, archivo, resultado, tildadas, aExcluir]);

  function limpiarInforme() {
    if (!window.confirm("¿Limpiar el informe? Se borra lo cargado en pantalla y lo tildado.")) return;
    if (resultado) anotar({ tipo: "limpiar", archivo, productos: resultado.filas.length });
    setArchivo(null);
    setResultado(null);
    setTildadas(new Set());
    setAExcluir(new Set());
    setError(null);
    setCostos(null);
    setErrorCostos(null);
    setBusqueda("");
    setSoloElegidos(false);
    if (inputArchivo.current) inputArchivo.current.value = "";
  }

  async function onArchivo(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    setArchivo(f.name);
    setResultado(null);
    setTildadas(new Set());
    setAExcluir(new Set());
    setError(null);
    setCostos(null);
    setErrorCostos(null);
    setBusqueda("");
    setSoloElegidos(false);
    setLeyendo(true);
    try {
      const r = await leerAlertaDeArchivo(f);
      if (!r.filas.length) {
        setError(
          r.tituloEncontrado
            ? `Encontré la tabla "${TITULO_ALERTA}", pero no pude leer sus filas: puede que haya cambiado el formato del informe.`
            : `No encontré la tabla "${TITULO_ALERTA}" en el archivo.`
        );
        return;
      }
      setResultado(r);
      cargarCostos(r);
      anotar({ tipo: "cargar", archivo: f.name, productos: r.filas.length });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo leer el archivo.");
    } finally {
      setLeyendo(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-xl border border-gray-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="archivo-scrapper" className="text-sm font-medium text-gray-700">
            Archivo del relevamiento (PDF, CSV o Excel)
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <BotonLogActividades />
            {(resultado || error) && (
              <button
                type="button"
                onClick={limpiarInforme}
                disabled={leyendo}
                className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-40"
              >
                Limpiar Informe
              </button>
            )}
          </div>
        </div>
        <input
          ref={inputArchivo}
          id="archivo-scrapper"
          type="file"
          accept={EXTENSIONES_ACEPTADAS}
          onChange={onArchivo}
          disabled={leyendo}
          className="block w-full text-sm text-gray-600 file:mr-3 file:rounded-md file:border-0 file:bg-blue-600 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-white hover:file:bg-blue-700 disabled:opacity-50"
        />
        <p className="text-xs text-gray-400">
          El archivo se lee en tu navegador; no se guarda en el sistema. El informe queda en pantalla hasta que
          tocás “Limpiar Informe”.
        </p>
        {leyendo && <p className="text-sm text-gray-500">Leyendo {archivo}…</p>}
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>

      {resultado && (
        <div className="space-y-2 rounded-xl border border-gray-200 bg-white p-4">
          <div>
            <h2 className="text-sm font-semibold text-gray-800">
              {TITULO_ALERTA} <span className="font-normal text-gray-500">· {resultado.filas.length} productos</span>
            </h2>
            {resultado.descripcion && <p className="text-xs text-gray-500">{resultado.descripcion}</p>}
            <p className="text-xs text-gray-400">{archivo}</p>
            {errorCostos && <p className="text-xs text-red-600">Mayorista: {errorCostos}</p>}
          </div>
          {/* Buscador, como en Exclusiones: filtra lo que se ve; lo tildado se mantiene aunque quede oculto. */}
          <div className="space-y-2 rounded-lg border border-gray-200 p-3">
            <input
              type="search"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar por SKU, producto o presentación…"
              aria-label="Buscar productos del informe"
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-400 focus:outline-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-gray-600">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={soloElegidos} onChange={(e) => setSoloElegidos(e.target.checked)} />
                Ver solo los elegidos
              </label>
              <span>
                {visibles.length} de {resultado.filas.length} productos · <b>{tildadas.size}</b> elegidos
              </span>
            </div>
          </div>
          <div className="max-h-[60dvh] overflow-auto rounded-lg border border-gray-100">
            <table className="min-w-full text-sm">
              <thead className="sticky top-0 z-10 bg-gray-50">
                <tr>
                  {COLUMNAS_ALERTA.flatMap((c, i) => [
                    <th
                      key={c}
                      className={`whitespace-nowrap px-3 py-2 text-xs font-semibold text-gray-600 ${i < 3 || c === "Más barato en" ? "text-left" : "text-right"}`}
                    >
                      {c}
                    </th>,
                    // "Mayorista" (precio de costo del sistema) va a la derecha de Present.
                    ...(c === "Present."
                      ? [
                          <th
                            key="mayorista"
                            title="Precio de costo cargado en el sistema para ese SKU"
                            className="whitespace-nowrap px-3 py-2 text-right text-xs font-semibold text-gray-600"
                          >
                            Mayorista
                          </th>,
                        ]
                      : []),
                  ])}
                  <th className="whitespace-nowrap px-3 py-2 text-right text-xs font-semibold text-gray-600">
                    Precio con descuento
                  </th>
                  <th
                    title="Ganancia sobre el costo (Mayorista) si se vende al precio con descuento"
                    className="whitespace-nowrap px-3 py-2 text-right text-xs font-semibold text-gray-600"
                  >
                    % Rentabilidad
                  </th>
                  <th className="whitespace-nowrap px-3 py-2 text-center text-xs font-semibold text-gray-600">
                    Elegir{tildadas.size > 0 && ` (${tildadas.size})`}
                  </th>
                  <th
                    title="Al publicar el precio en Tiendanube, el producto queda tildado en Scrapper › Exclusiones"
                    className="whitespace-nowrap px-3 py-2 text-center text-xs font-semibold text-gray-600"
                  >
                    Aplicar a Exclusiones{aExcluir.size > 0 && ` (${aExcluir.size})`}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {visibles.map(({ f, i }, n) => {
                  const costo = costoDe(f.sku);
                  const nuevo = precioConDescuento(f.tuPrecio, f.arribaDelMejor);
                  const bajoCosto = costo !== null && nuevo !== null && nuevo < costo;
                  const rentabilidad = rentabilidadSobreCosto(nuevo, costo);
                  return (
                  <tr
                    key={i}
                    className={
                      tildadas.has(i)
                        ? "bg-blue-50"
                        : bajoCosto
                          ? "bg-red-100 hover:bg-red-200/70"
                          : // Filas intercaladas (el rojo de "debajo del costo" tiene prioridad).
                            n % 2 === 1
                            ? "bg-gray-100 hover:bg-gray-200/70"
                            : "bg-white hover:bg-gray-50"
                    }
                  >
                    <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs text-gray-500">{f.sku ?? "—"}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-gray-800">{f.producto}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-gray-600">{f.presentacion}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-gray-700">
                      {costos === null ? (
                        <span className="text-gray-300">…</span>
                      ) : costo !== null ? (
                        pesos(costo)
                      ) : (
                        <span className="text-gray-300" title={f.sku ? "Ese SKU no está en el sistema" : "El informe no trae SKU"}>—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right font-medium tabular-nums">{pesos(f.tuPrecio)}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{pesos(f.puppis)}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{pesos(f.mercadoLibre)}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{pesos(f.misPichos)}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{pesos(f.google)}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-xs text-gray-600">{f.masBaratoEn ?? "—"}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right font-medium tabular-nums text-red-600">
                      {porcentaje(f.arribaDelMejor)}
                    </td>
                    <td
                      className={`whitespace-nowrap px-3 py-1.5 text-right font-medium tabular-nums ${bajoCosto ? "text-red-600" : "text-green-700"}`}
                      title={bajoCosto ? `Queda debajo del costo (${pesos(costo)})` : undefined}
                    >
                      {pesos(nuevo)}
                      {bajoCosto && <span className="block text-xs font-semibold">⚠ debajo del costo</span>}
                    </td>
                    <td
                      className={`whitespace-nowrap px-3 py-1.5 text-right font-medium tabular-nums ${
                        rentabilidad === null ? "text-gray-300" : rentabilidad < 0 ? "text-red-600" : "text-green-700"
                      }`}
                    >
                      {costos === null ? "…" : porcentaje(rentabilidad)}
                    </td>
                    <td className="px-3 py-1.5 text-center">
                      <input
                        type="checkbox"
                        checked={tildadas.has(i)}
                        onChange={() => alternar(i)}
                        aria-label={`Elegir ${f.producto} ${f.presentacion}`}
                        className="h-4 w-4 cursor-pointer accent-blue-600"
                      />
                    </td>
                    <td className="px-3 py-1.5 text-center">
                      <input
                        type="checkbox"
                        checked={aExcluir.has(i)}
                        onChange={() => alternarExclusion(i)}
                        disabled={!tildadas.has(i)}
                        title={tildadas.has(i) ? undefined : "Primero elegí la fila"}
                        aria-label={`Aplicar a Exclusiones ${f.producto} ${f.presentacion}`}
                        className="h-4 w-4 cursor-pointer accent-orange-500 disabled:cursor-not-allowed disabled:opacity-30"
                      />
                    </td>
                  </tr>
                  );
                })}
                {visibles.length === 0 && (
                  <tr>
                    <td colSpan={COLUMNAS_ALERTA.length + 5} className="px-3 py-6 text-center text-gray-500">
                      No hay productos que coincidan con la búsqueda.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {/* Al cambiar el archivo o los tildes se vuelve a armar la revisión. */}
          <ImpactarTN
            key={`${archivo}|${[...tildadas].sort((a, b) => a - b).join(",")}|${[...aExcluir].sort((a, b) => a - b).join(",")}`}
            filas={resultado.filas.flatMap((f, i) =>
              tildadas.has(i)
                ? [{
                    clave: i,
                    sku: f.sku,
                    producto: f.producto,
                    presentacion: f.presentacion,
                    tuPrecio: f.tuPrecio,
                    precioNuevo: precioConDescuento(f.tuPrecio, f.arribaDelMejor),
                    costo: costoDe(f.sku),
                    aplicarExclusion: aExcluir.has(i),
                  }]
                : []
            )}
          />
        </div>
      )}
    </div>
  );
}
