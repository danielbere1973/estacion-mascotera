import Link from "next/link";
import { getVentasPendientesCobro } from "@/lib/cashflow";
import { formatCurrency, formatDate } from "@/lib/format";
import { aIso, rangoDesdeParams } from "../../fechas";
import { CAMPOS, esCampo, registrosPendientes, type Campo, type RegistroPendiente } from "../pivot";

// Composición de un valor de la tabla dinámica de pendientes de cobro: las partes de lo pendiente
// que caen en esa celda. Se recalcula igual que la tabla, filtrando por el valor de fila y/o columna.
// ?concepto=pendientesVentas|pendientesVentasInternas&desde&hasta&fila=<campo>&vf=<clave>&col=<campo>&vc=<clave>

const ddmmaa = (iso: string) => iso.split("-").reverse().join("/");

export default async function ComposicionPage({
  searchParams,
}: {
  searchParams: Promise<{ concepto?: string; desde?: string; hasta?: string; fila?: string; vf?: string; col?: string; vc?: string }>;
}) {
  const params = await searchParams;
  const { desde, hasta, hastaExclusivo } = rangoDesdeParams(params);
  const internas = params.concepto === "pendientesVentasInternas";
  const valido = internas || params.concepto === "pendientesVentas";

  // Filtros: cada eje cuenta solo si viene el campo y su valor.
  const filtros: { campo: Campo; clave: string }[] = [];
  if (esCampo(params.fila) && params.vf !== undefined) filtros.push({ campo: params.fila, clave: params.vf });
  if (esCampo(params.col) && params.vc !== undefined) filtros.push({ campo: params.col, clave: params.vc });

  const ventas = valido ? (await getVentasPendientesCobro({ desde, hasta: hastaExclusivo })).filter((v) => v.interna === internas) : [];
  const registros = registrosPendientes(ventas)
    .filter((r) => filtros.every((f) => CAMPOS[f.campo].valor(r).clave === f.clave))
    .sort((a, b) => a.venta.localeCompare(b.venta, "es", { numeric: true }) || a.monto - b.monto);

  // Texto del filtro con el mismo formato que la tabla (lo toma de cualquier registro que cumpla).
  const filtroTexto = filtros.map((f) => {
    const label = registros[0] ? CAMPOS[f.campo].valor(registros[0]).label : f.clave;
    return `${CAMPOS[f.campo].label}: ${label}`;
  });
  const total = registros.reduce((a, r) => a + r.monto, 0);
  const totalBruto = registros.reduce((a, r) => a + r.bruto, 0);
  const totalComision = registros.reduce((a, r) => a + r.comision, 0);
  const cantidadVentas = new Set(registros.map((r) => r.venta)).size;
  const estado = (r: RegistroPendiente) =>
    r.sinPago ? "Sin pago registrado" : r.fechaAcreditacion ? `A acreditar el ${ddmmaa(r.fechaAcreditacion)}` : "Sin fecha de acreditación";

  const volver = `/dashboard-2/detalle?${new URLSearchParams({ concepto: params.concepto ?? "", desde: aIso(desde), hasta: aIso(hasta) })}`;

  return (
    <div className="space-y-4">
      <div>
        <Link href={volver} className="text-xs text-gray-400 hover:text-gray-600">
          ← {internas ? "Ventas internas" : "Ventas"} pendientes de cobro
        </Link>
        <h1 className="mt-1 text-xl font-semibold text-gray-900">Composición del valor</h1>
        <p className="mt-1 text-sm text-gray-500">
          {internas ? "Ventas internas" : "Ventas"} pendientes de cobro · del {formatDate(desde)} al {formatDate(hasta)}
        </p>
        <p className="mt-1 text-sm text-gray-700">
          {filtroTexto.length ? filtroTexto.join(" · ") : "Total general"} · {cantidadVentas} venta{cantidadVentas !== 1 ? "s" : ""} ·{" "}
          <span className="font-semibold text-gray-900">{formatCurrency(total)}</span>
        </p>
      </div>

      {!valido ? (
        <p className="text-sm text-gray-500">No se reconoce ese detalle.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
                <th className="px-3 py-2">Venta</th>
                <th className="px-3 py-2">Fecha venta</th>
                <th className="px-3 py-2">Medio de pago</th>
                <th className="px-3 py-2">Acreditación</th>
                <th className="px-3 py-2 text-right">Bruto</th>
                <th className="px-3 py-2 text-right">Costos de cobranza</th>
                <th className="px-3 py-2 text-right">Neto</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {registros.map((r, i) => (
                <tr key={i}>
                  <td className="px-3 py-2">
                    {r.href ? (
                      <Link href={r.href} className="font-medium text-blue-700 hover:underline">{r.venta}</Link>
                    ) : (
                      <span className="font-medium text-gray-900">{r.venta}</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-gray-500">{ddmmaa(r.fechaVenta)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-gray-700">{r.medioPago || "—"}</td>
                  <td className={`whitespace-nowrap px-3 py-2 ${r.sinPago || !r.fechaAcreditacion ? "font-medium text-amber-600" : "text-gray-700"}`}>
                    {estado(r)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-gray-500">{formatCurrency(r.bruto)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-gray-500">
                    {r.comision > 0.005 ? `−${formatCurrency(r.comision)}` : "—"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-gray-900">{formatCurrency(r.monto)}</td>
                </tr>
              ))}
              {registros.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-sm text-gray-400">No hay pendientes para ese valor.</td>
                </tr>
              )}
            </tbody>
            {registros.length > 0 && (
              <tfoot>
                <tr className="border-t border-gray-200 bg-gray-50 font-semibold">
                  <td className="px-3 py-2" colSpan={4}>Total</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatCurrency(totalBruto)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {totalComision > 0.005 ? `−${formatCurrency(totalComision)}` : "—"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatCurrency(total)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </div>
  );
}
