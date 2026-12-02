import Link from "next/link";
import {
  FILAS_EGRESO,
  FILAS_INGRESO,
  getComprasImpagas,
  getMovimientosPeriodo,
  getVentasPendientesCobro,
  type ClaveFila,
  type PagoPendiente,
  type PartePendiente,
} from "@/lib/cashflow";
import { formatCurrency, formatDate } from "@/lib/format";
import { aIso, rangoDesdeParams } from "../fechas";
import { TablaDinamica, type RegistroPendiente } from "./tabla-dinamica";

// pagos: solo en las ventas pendientes de cobro, para mostrar la fecha de acreditación de cada pago.
// medioPago: solo en las ventas.
// partes: lo pendiente de cada venta por medio y fecha de acreditación, para el resumen.
type Fila = {
  fecha: Date;
  monto: number;
  titulo: string;
  detalle?: string;
  href?: string;
  medioPago?: string;
  pagos?: PagoPendiente[];
  partes?: PartePendiente[];
  cliente?: string;
};
type Seccion = { titulo: string; filas: Fila[] };

// fechaAcreditacion es una fecha sola guardada a medianoche UTC: se muestra el día tal cual.
const fmtDiaUtc = (d: Date) => d.toISOString().slice(0, 10).split("-").reverse().join("/");

function Acreditaciones({ pagos }: { pagos: PagoPendiente[] }) {
  if (pagos.length === 0) return <span className="text-gray-400">Sin pagos</span>;
  return (
    <ul className="space-y-0.5">
      {pagos.map((p, i) => (
        <li key={i} className="whitespace-nowrap">
          {p.fechaAcreditacion ? (
            <span className={p.acreditado ? "text-gray-700" : "font-medium text-amber-600"}>
              {fmtDiaUtc(p.fechaAcreditacion)}
              {!p.acreditado && " (a acreditar)"}
            </span>
          ) : (
            <span className="font-medium text-amber-600">Sin fecha</span>
          )}
          {pagos.length > 1 && <span className="text-gray-400"> · {formatCurrency(p.monto)}</span>}
        </li>
      ))}
    </ul>
  );
}

// Orden de las columnas: ?orden=<columna>&dir=asc|desc. Por defecto, por fecha de la más vieja a la más nueva.
const COLUMNAS_ORDEN = ["fecha", "concepto", "medio", "acreditacion", "importe"] as const;
type ColumnaOrden = (typeof COLUMNAS_ORDEN)[number];
type Dir = "asc" | "desc";

// Valor de cada fila para ordenar. Acreditación: la primera fecha de sus pagos; sin fecha va al final.
function valorOrden(f: Fila, col: ColumnaOrden): string | number | null {
  switch (col) {
    case "fecha":
      return f.fecha.getTime();
    case "concepto":
      return f.titulo;
    case "medio":
      return f.medioPago || null;
    case "acreditacion": {
      const fechas = (f.pagos ?? []).flatMap((p) => (p.fechaAcreditacion ? [p.fechaAcreditacion.getTime()] : []));
      return fechas.length ? Math.min(...fechas) : null;
    }
    case "importe":
      return f.monto;
  }
}

function ordenar(filas: Fila[], col: ColumnaOrden, dir: Dir): Fila[] {
  const signo = dir === "asc" ? 1 : -1;
  return [...filas].sort((a, b) => {
    const va = valorOrden(a, col);
    const vb = valorOrden(b, col);
    // Los vacíos siempre al final, en los dos sentidos.
    if (va === null || vb === null) return va === vb ? 0 : va === null ? 1 : -1;
    const cmp =
      typeof va === "number" && typeof vb === "number"
        ? va - vb
        : String(va).localeCompare(String(vb), "es", { numeric: true, sensitivity: "base" });
    return cmp !== 0 ? cmp * signo : a.fecha.getTime() - b.fecha.getTime();
  });
}

// Título de columna que ordena: un clic ordena de A a Z (o de menor a mayor), otro de Z a A.
function Encabezado({
  col,
  label,
  orden,
  hrefOrden,
  alDerecha,
}: {
  col: ColumnaOrden;
  label: string;
  orden: { col: ColumnaOrden; dir: Dir };
  hrefOrden: (col: ColumnaOrden, dir: Dir) => string;
  alDerecha?: boolean;
}) {
  const activa = orden.col === col;
  const siguiente: Dir = activa && orden.dir === "asc" ? "desc" : "asc";
  return (
    <th className={`px-3 py-2 ${alDerecha ? "text-right" : ""}`}>
      <Link
        href={hrefOrden(col, siguiente)}
        scroll={false}
        title={siguiente === "asc" ? "Ordenar de A a Z" : "Ordenar de Z a A"}
        className={`inline-flex items-center gap-1 hover:text-gray-800 ${activa ? "text-gray-800" : ""}`}
      >
        {label}
        <span className={activa ? "" : "text-gray-300"}>{activa ? (orden.dir === "asc" ? "▲" : "▼") : "↕"}</span>
      </Link>
    </th>
  );
}

// Resumen tipo tabla dinámica de lo pendiente de cobro: filas por fecha de acreditación (de la más
// cercana a la más lejana; al final lo que no tiene fecha y lo que todavía no tiene pago registrado),
// columnas por medio de pago, con totales por fila, por columna y general.
const SIN_FECHA = "sin-fecha";
const SIN_PAGO = "sin-pago";

function ResumenPendientes({ partes }: { partes: PartePendiente[] }) {
  const claveFecha = (p: PartePendiente) =>
    p.sinPago ? SIN_PAGO : p.fechaAcreditacion ? p.fechaAcreditacion.toISOString().slice(0, 10) : SIN_FECHA;
  const rank = (k: string) => (k === SIN_PAGO ? 2 : k === SIN_FECHA ? 1 : 0);
  const fechas = [...new Set(partes.map(claveFecha))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const medios = [...new Set(partes.map((p) => p.medioPago || "Sin medio"))].sort((a, b) =>
    a.localeCompare(b, "es", { sensitivity: "base" })
  );

  const celda = new Map<string, number>();
  for (const p of partes) {
    const k = `${claveFecha(p)}|${p.medioPago || "Sin medio"}`;
    celda.set(k, (celda.get(k) ?? 0) + p.monto);
  }
  const valor = (f: string, m: string) => celda.get(`${f}|${m}`) ?? 0;
  const totalFila = (f: string) => medios.reduce((a, m) => a + valor(f, m), 0);
  const totalMedio = (m: string) => fechas.reduce((a, f) => a + valor(f, m), 0);
  const totalGeneral = partes.reduce((a, p) => a + p.monto, 0);
  const etiqueta = (f: string) =>
    f === SIN_PAGO ? "Sin pago registrado" : f === SIN_FECHA ? "Sin fecha de acreditación" : fmtDiaUtc(new Date(`${f}T00:00:00Z`));
  const importe = (n: number) => (Math.abs(n) > 0.005 ? formatCurrency(n) : <span className="text-gray-300">—</span>);

  return (
    <section className="space-y-2 pt-4">
      <h2 className="text-sm font-semibold text-gray-700">Resumen por medio de pago y fecha de acreditación</h2>
      <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
              <th className="whitespace-nowrap px-3 py-2">Fecha acreditación</th>
              {medios.map((m) => (
                <th key={m} className="whitespace-nowrap px-3 py-2 text-right">{m}</th>
              ))}
              <th className="whitespace-nowrap px-3 py-2 text-right">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {fechas.map((f) => (
              <tr key={f}>
                <td className={`whitespace-nowrap px-3 py-2 ${rank(f) ? "font-medium text-amber-600" : "text-gray-700"}`}>{etiqueta(f)}</td>
                {medios.map((m) => (
                  <td key={m} className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-gray-900">{importe(valor(f, m))}</td>
                ))}
                <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums text-gray-900">{formatCurrency(totalFila(f))}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-gray-200 bg-gray-50 font-semibold">
              <td className="px-3 py-2">Total</td>
              {medios.map((m) => (
                <td key={m} className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatCurrency(totalMedio(m))}</td>
              ))}
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatCurrency(totalGeneral)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

// Registros para la tabla dinámica: una línea por cada parte de lo pendiente de cada venta.
const aDia = (d: Date) => d.toISOString().slice(0, 10);
function registrosPendientes(filas: Fila[]): RegistroPendiente[] {
  return filas.flatMap((f) =>
    (f.partes ?? []).map((p) => ({
      venta: f.titulo,
      cliente: f.cliente ?? "",
      fechaVenta: aDia(f.fecha),
      medioPago: p.medioPago,
      fechaAcreditacion: p.fechaAcreditacion ? aDia(p.fechaAcreditacion) : null,
      sinPago: p.sinPago,
      monto: p.monto,
    }))
  );
}

const FILAS = [...FILAS_INGRESO, ...FILAS_EGRESO];
const labelDe = (clave: ClaveFila) => FILAS.find((f) => f.clave === clave)!.label;
const esClave = (c: string): c is ClaveFila => FILAS.some((f) => f.clave === c);

// Arma las secciones del listado según el concepto cliqueado en Dashboard 2. Cada una sale de la
// misma función que calcula su cuadro, así el total del detalle coincide con el del dashboard.
async function seccionesDe(
  concepto: string,
  periodo: { desde: Date; hasta: Date },
  proveedorId?: number
): Promise<{ titulo: string; secciones: Seccion[] } | null> {
  const porClave = async (claves: readonly ClaveFila[]) => {
    const movimientos = await getMovimientosPeriodo(periodo);
    return claves.map((clave) => ({ titulo: labelDe(clave), filas: movimientos.filter((m) => m.clave === clave) }));
  };

  if (esClave(concepto)) return { titulo: labelDe(concepto), secciones: await porClave([concepto]) };
  if (concepto === "ingresos") return { titulo: "Total de Ingresos", secciones: await porClave(FILAS_INGRESO.map((f) => f.clave)) };
  if (concepto === "egresos") return { titulo: "Total de Egresos", secciones: await porClave(FILAS_EGRESO.map((f) => f.clave)) };

  if (concepto === "pendientesVentas" || concepto === "pendientesVentasInternas") {
    const internas = concepto === "pendientesVentasInternas";
    const ventas = (await getVentasPendientesCobro(periodo)).filter((v) => v.interna === internas);
    const titulo = internas ? "Ventas internas pendientes de cobro" : "Ventas pendientes de cobro";
    return { titulo, secciones: [{ titulo, filas: ventas }] };
  }

  if (concepto === "comprasImpagas") {
    const compras = await getComprasImpagas(periodo, proveedorId);
    const titulo = proveedorId && compras[0] ? `Compras sin pagar · ${compras[0].proveedor}` : "Compras sin pagar";
    return { titulo, secciones: [{ titulo, filas: compras }] };
  }

  return null;
}

export default async function DetalleDashboard2Page({
  searchParams,
}: {
  searchParams: Promise<{ concepto?: string; desde?: string; hasta?: string; proveedor?: string; orden?: string; dir?: string }>;
}) {
  const params = await searchParams;
  const { desde, hasta, hastaExclusivo } = rangoDesdeParams(params);
  const proveedorId = params.proveedor && /^\d+$/.test(params.proveedor) ? Number(params.proveedor) : undefined;
  const resultado = await seccionesDe(params.concepto ?? "", { desde, hasta: hastaExclusivo }, proveedorId);
  const volver = `/dashboard-2?desde=${aIso(desde)}&hasta=${aIso(hasta)}`;
  const orden = {
    col: (COLUMNAS_ORDEN as readonly string[]).includes(params.orden ?? "") ? (params.orden as ColumnaOrden) : "fecha",
    dir: (params.dir === "desc" ? "desc" : "asc") as Dir,
  };
  // Mismo detalle (concepto, fechas, proveedor) con otro orden.
  const hrefOrden = (col: ColumnaOrden, dir: Dir) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v && k !== "orden" && k !== "dir") sp.set(k, v);
    sp.set("orden", col);
    sp.set("dir", dir);
    return `/dashboard-2/detalle?${sp}`;
  };

  if (!resultado) {
    return (
      <div className="space-y-2">
        <Link href={volver} className="text-xs text-gray-400 hover:text-gray-600">← Dashboard 2</Link>
        <p className="text-sm text-gray-500">No se reconoce ese detalle.</p>
      </div>
    );
  }

  const total = resultado.secciones.reduce((acc, s) => acc + s.filas.reduce((a, f) => a + f.monto, 0), 0);
  const cantidad = resultado.secciones.reduce((acc, s) => acc + s.filas.length, 0);
  const variasSecciones = resultado.secciones.length > 1;
  const conAcreditacion = resultado.secciones.some((s) => s.filas.some((f) => f.pagos));

  return (
    <div className="space-y-4">
      <div>
        <Link href={volver} className="text-xs text-gray-400 hover:text-gray-600">← Dashboard 2</Link>
        <h1 className="mt-1 text-xl font-semibold text-gray-900">{resultado.titulo}</h1>
        <p className="mt-1 text-sm text-gray-500">
          Del {formatDate(desde)} al {formatDate(hasta)} · {cantidad} movimiento{cantidad !== 1 ? "s" : ""} ·{" "}
          <span className="font-semibold text-gray-900">{formatCurrency(total)}</span>
        </p>
      </div>

      {resultado.secciones.map((s) => {
        const filas = ordenar(s.filas, orden.col, orden.dir);
        const subtotal = filas.reduce((a, f) => a + f.monto, 0);
        const conMedioPago = s.filas.some((f) => f.medioPago !== undefined);
        const columnas = 3 + (conMedioPago ? 1 : 0) + (conAcreditacion ? 1 : 0);
        return (
          <section key={s.titulo} className="space-y-2">
            {variasSecciones && (
              <h2 className="flex justify-between text-sm font-semibold text-gray-700">
                <span>{s.titulo}</span>
                <span className="tabular-nums">{formatCurrency(subtotal)}</span>
              </h2>
            )}
            <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
                    <Encabezado col="fecha" label="Fecha" orden={orden} hrefOrden={hrefOrden} />
                    <Encabezado col="concepto" label="Concepto" orden={orden} hrefOrden={hrefOrden} />
                    {conMedioPago && <Encabezado col="medio" label="Medio de pago" orden={orden} hrefOrden={hrefOrden} />}
                    {conAcreditacion && (
                      <Encabezado col="acreditacion" label="Fecha acreditación" orden={orden} hrefOrden={hrefOrden} />
                    )}
                    <Encabezado col="importe" label="Importe" orden={orden} hrefOrden={hrefOrden} alDerecha />
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filas.map((f, i) => (
                    <tr key={i}>
                      <td className="whitespace-nowrap px-3 py-2 align-top text-gray-500">{formatDate(f.fecha)}</td>
                      <td className="px-3 py-2">
                        {f.href ? (
                          <Link href={f.href} className="font-medium text-blue-700 hover:underline">{f.titulo}</Link>
                        ) : (
                          <span className="font-medium text-gray-900">{f.titulo}</span>
                        )}
                        {f.detalle && <p className="text-xs text-gray-500">{f.detalle}</p>}
                      </td>
                      {conMedioPago && (
                        <td className="px-3 py-2 align-top text-gray-700">{f.medioPago || "—"}</td>
                      )}
                      {conAcreditacion && (
                        <td className="px-3 py-2 align-top text-xs">
                          <Acreditaciones pagos={f.pagos ?? []} />
                        </td>
                      )}
                      <td className="whitespace-nowrap px-3 py-2 text-right align-top tabular-nums text-gray-900">
                        {formatCurrency(f.monto)}
                      </td>
                    </tr>
                  ))}
                  {filas.length === 0 && (
                    <tr>
                      <td colSpan={columnas} className="px-3 py-6 text-center text-sm text-gray-400">Sin movimientos en el período.</td>
                    </tr>
                  )}
                </tbody>
                {filas.length > 0 && (
                  <tfoot>
                    <tr className="border-t border-gray-200 bg-gray-50 font-semibold">
                      <td className="px-3 py-2" colSpan={columnas - 1}>Total</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(subtotal)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            {s.filas.some((f) => f.partes) && (
              <>
                <ResumenPendientes partes={s.filas.flatMap((f) => f.partes ?? [])} />
                <TablaDinamica registros={registrosPendientes(s.filas)} />
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}
