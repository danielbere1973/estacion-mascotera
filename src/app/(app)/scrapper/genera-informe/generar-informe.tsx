"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { calcularInforme, type FilaLeida } from "@/lib/precios-mercado/calculo";
import { guardarInforme, informeAnterior, leerLoteCompetencia, prepararInforme } from "./actions";

const TAMANIO_TANDA = 5;

type Estado =
  | { fase: "inicio" }
  | { fase: "generando"; progreso: number; paso: string }
  | { fase: "listo"; url: string; nombre: string; resumen: string }
  | { fase: "error"; mensaje: string };

// Genera el PDF paso a paso: Tiendanube → competencia por tandas → cálculo → PDF.
// La barra avanza con cada tanda de productos leída.
export function GenerarInforme({ titulo }: { titulo: string }) {
  const [estado, setEstado] = useState<Estado>({ fase: "inicio" });
  const urlRef = useRef<string | null>(null);
  const router = useRouter();

  // Libera el PDF anterior al generar otro o al salir de la página.
  useEffect(() => () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
  }, []);

  async function generar() {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    try {
      setEstado({ fase: "generando", progreso: 2, paso: "Leyendo tus precios en Tiendanube…" });
      const filas: FilaLeida[] = await prepararInforme();
      const porId = new Map(filas.map((f) => [f.vinculoId, f]));

      const ids = filas.map((f) => f.vinculoId);
      for (let i = 0; i < ids.length; i += TAMANIO_TANDA) {
        const tanda = ids.slice(i, i + TAMANIO_TANDA);
        setEstado({
          fase: "generando",
          progreso: 5 + Math.round((i / ids.length) * 85),
          paso: `Leyendo precios de la competencia: ${i} de ${ids.length} productos…`,
        });
        const precios = await leerLoteCompetencia(tanda);
        for (const p of precios) Object.assign(porId.get(p.vinculoId)!, p);
      }

      setEstado({ fase: "generando", progreso: 91, paso: "Comparando con el informe anterior…" });
      const anterior = await informeAnterior();
      const informe = calcularInforme(filas, anterior ? { fecha: new Date(anterior.fecha), filas: anterior.filas } : null);

      setEstado({ fase: "generando", progreso: 94, paso: "Guardando el relevamiento…" });
      const r = informe.resumen;
      await guardarInforme(
        filas.map((f) => ({ vinculoId: f.vinculoId, sku: f.sku, precioEm: f.precioEm })),
        { leidos: filas.length, comparados: r.n, barato: r.nBarato, linea: r.nLinea, caro: r.nCaro, alertas: informe.alertas.length },
      );

      setEstado({ fase: "generando", progreso: 97, paso: "Armando el PDF…" });
      const { generarPdfInforme, nombreArchivoInforme } = await import("@/lib/precios-mercado/pdf");
      const blob = generarPdfInforme(informe);
      const url = URL.createObjectURL(blob);
      urlRef.current = url;
      setEstado({
        fase: "listo",
        url,
        nombre: nombreArchivoInforme(informe.fecha),
        resumen: `${r.n} presentaciones comparadas · ${r.nBarato} más baratas · ${r.nLinea} en línea · ${r.nCaro} más caras · ${informe.alertas.length} alertas`,
      });
      router.refresh(); // actualiza el log de informes
    } catch (e) {
      setEstado({ fase: "error", mensaje: e instanceof Error ? e.message : "No se pudo generar el informe." });
    }
  }

  const generando = estado.fase === "generando";

  return (
    <div className="space-y-4 rounded-xl border border-gray-200 bg-white p-4">
      <div className="rounded-lg border border-gray-300 bg-gray-50 px-4 py-3">
        <p className="text-base font-semibold text-gray-900">{titulo}</p>
      </div>

      <button
        type="button"
        onClick={generar}
        disabled={generando}
        className="w-full rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
      >
        {generando ? "Generando…" : estado.fase === "listo" ? "Generar de nuevo" : "Generar informe"}
      </button>

      {generando && (
        <div className="space-y-1" aria-live="polite">
          <div
            className="h-3 w-full overflow-hidden rounded-full bg-gray-200"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={estado.progreso}
            aria-label="Progreso del informe"
          >
            <div className="h-full rounded-full bg-blue-600 transition-all duration-300" style={{ width: `${estado.progreso}%` }} />
          </div>
          <p className="flex justify-between text-xs text-gray-500">
            <span>{estado.paso}</span>
            <span className="tabular-nums">{estado.progreso}%</span>
          </p>
        </div>
      )}

      {estado.fase === "listo" && (
        <div className="space-y-2 rounded-lg border border-green-200 bg-green-50 p-3">
          <div className="h-3 w-full rounded-full bg-green-600" aria-hidden />
          <p className="text-sm font-medium text-green-800">Informe listo · {estado.resumen}</p>
          <a
            href={estado.url}
            download={estado.nombre}
            className="inline-block w-full rounded-md bg-green-600 px-4 py-2 text-center text-sm font-semibold text-white hover:bg-green-700 sm:w-auto"
          >
            ⬇ Descargar PDF
          </a>
        </div>
      )}

      {estado.fase === "error" && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{estado.mensaje}</p>}
    </div>
  );
}
