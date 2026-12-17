import { prisma } from "@/lib/prisma";

// Cashflow (mensual de un año) y totales de Dashboard 2. Parte de los criterios del Dashboard
// (lib/metrics.ts), salvo que acá las ventas internas suman como ingreso:
// - Ventas: detalle × precio con descuento + envío cobrado al cliente, por fecha de venta.
// - Ventas internas: mismo cálculo, en su propia fila. A diferencia del Dashboard, acá suman:
//   se retribuye su costo y se registra la venta, así que es plata que entra.
// - Consignaciones: nuestra comisión (2/3 de la ganancia) de lo recibido en consignación que se
//   registró sin "Nueva venta" (con venta vinculada ya está dentro de Ventas).
// - Compras: cantidad × costo con descuento + envío, por fecha de compra.
// - Comisiones de cobro: costos de cada venta (CostoVenta), por fecha de venta.
// - Gastos: por tipo (fijos, variables, marketing, excepcionales), por fecha del gasto.
// Los meses se cortan en UTC, igual que los períodos del Dashboard.

export const FILAS_INGRESO = [
  { clave: "ventas", label: "Ventas" },
  { clave: "ventasInternas", label: "Ventas internas" },
  { clave: "consignaciones", label: "Comisión consignaciones" },
] as const;

export const FILAS_EGRESO = [
  { clave: "compras", label: "Compras de mercadería" },
  { clave: "comisiones", label: "Comisiones de cobro" },
  { clave: "gastosFijos", label: "Gastos fijos" },
  { clave: "gastosVariables", label: "Gastos variables" },
  { clave: "gastosExcepcionales", label: "Gastos OTC (Excepcional, única vez)" },
] as const;

export type ClaveFila = (typeof FILAS_INGRESO)[number]["clave"] | (typeof FILAS_EGRESO)[number]["clave"];

// Importes por fila: 12 (enero a diciembre) en el cashflow anual.
export type Cashflow = Record<ClaveFila, number[]>;

const CLAVE_POR_TIPO_GASTO = {
  FIJO: "gastosFijos",
  VARIABLE: "gastosVariables",
  MARKETING: "gastosVariables", // tipo dado de baja: se cuenta como variable
  EXCEPCIONAL: "gastosExcepcionales",
} as const;

type Rango = { gte?: Date; lt?: Date };
type Periodo = { desde?: Date; hasta?: Date };
const aRango = (periodo: Periodo): Rango => ({
  ...(periodo.desde ? { gte: periodo.desde } : {}),
  ...(periodo.hasta ? { lt: periodo.hasta } : {}),
});

// Un movimiento que suma en una fila del cashflow. Los totales (Cashflow, Dashboard 2) salen de
// sumar estas mismas listas, así el detalle de Dashboard 2 siempre coincide con su cuadro.
export type Movimiento = {
  clave: ClaveFila;
  fecha: Date;
  monto: number;
  titulo: string;
  detalle?: string;
  href?: string;
  medioPago?: string; // solo en ventas
};

const pesos = (n: number) => n.toLocaleString("es-AR", { maximumFractionDigits: 2 });
const totalDetalles = (detalles: { cantidad: number; precioVentaUnitario: unknown; descuentoPorcentaje: unknown }[]) =>
  detalles.reduce(
    (acc, d) => acc + d.cantidad * Number(d.precioVentaUnitario) * (1 - Number(d.descuentoPorcentaje ?? 0) / 100),
    0
  );
const totalCompra = (c: { cantidad: number; precioCostoUnitario: unknown; descuentoPorcentaje: unknown; costoEnvio: unknown }) =>
  c.cantidad * Number(c.precioCostoUnitario) * (1 - Number(c.descuentoPorcentaje ?? 0) / 100) + Number(c.costoEnvio ?? 0);
const detalleCompra = (c: { cantidad: number; precioCostoUnitario: unknown; descuentoPorcentaje: unknown; costoEnvio: unknown }) =>
  `${c.cantidad} × $${pesos(Number(c.precioCostoUnitario))}` +
  (Number(c.descuentoPorcentaje) ? ` − ${Number(c.descuentoPorcentaje)}%` : "") +
  (Number(c.costoEnvio ?? 0) ? ` + envío $${pesos(Number(c.costoEnvio))}` : "");
const nombreCliente = (c: { nombre: string; apellido: string }) => `${c.nombre} ${c.apellido}`.trim();
// Medio de pago de una venta: los de sus pagos registrados (sin repetir); si no tiene pagos, el que se
// cargó en la venta.
const medioPagoVenta = (v: { medioPago: string; pagos: { medioPago: string }[] }) =>
  v.pagos.length > 0 ? [...new Set(v.pagos.map((p) => p.medioPago))].join(", ") : v.medioPago;

// Todos los movimientos del rango (sin desde/hasta = todo).
export async function getMovimientos(rango: Rango): Promise<Movimiento[]> {
  const [ventas, consignaciones, compras, gastos] = await Promise.all([
    prisma.venta.findMany({
      where: { fechaVenta: rango },
      select: {
        id: true,
        fechaVenta: true,
        esVentaInterna: true,
        costoEnvio: true,
        medioPago: true,
        pagos: { select: { medioPago: true }, orderBy: { fechaPago: "asc" } },
        cliente: { select: { nombre: true, apellido: true } },
        detalles: {
          select: { cantidad: true, precioVentaUnitario: true, descuentoPorcentaje: true, producto: { select: { nombre: true } } },
        },
        costos: { select: { concepto: true, montoCalculado: true } },
      },
    }),
    prisma.ventaConsignacion.findMany({
      where: { fecha: rango, detalleVentaId: null, detalle: { consignacion: { direccion: "RECIBIMOS" } } },
      select: {
        fecha: true,
        cantidad: true,
        precioVentaReal: true,
        detalle: {
          select: {
            precioCosto: true,
            descripcion: true,
            producto: { select: { nombre: true } },
            consignacion: { select: { id: true, socio: { select: { nombre: true } } } },
          },
        },
      },
    }),
    prisma.compra.findMany({
      where: { fechaCompra: rango },
      select: {
        id: true,
        fechaCompra: true,
        cantidad: true,
        precioCostoUnitario: true,
        descuentoPorcentaje: true,
        costoEnvio: true,
        proveedor: { select: { nombre: true } },
        producto: { select: { nombre: true } },
      },
    }),
    prisma.gasto.findMany({
      where: { fechaGasto: rango },
      select: { id: true, fechaGasto: true, monto: true, tipoGasto: true, categoriaGasto: true, descripcion: true },
    }),
  ]);

  const movimientos: Movimiento[] = [];

  for (const v of ventas) {
    const href = `/ventas/${v.id}/editar`;
    const titulo = `Venta #${v.id} · ${nombreCliente(v.cliente)}`;
    const envio = Number(v.costoEnvio);
    movimientos.push({
      clave: v.esVentaInterna ? "ventasInternas" : "ventas",
      fecha: v.fechaVenta,
      monto: totalDetalles(v.detalles) + envio,
      titulo,
      detalle: v.detalles.map((d) => `${d.cantidad}x ${d.producto.nombre}`).join(", ") + (envio ? ` · envío $${pesos(envio)}` : ""),
      href,
      medioPago: medioPagoVenta(v),
    });
    const comision = v.costos.reduce((acc, c) => acc + Number(c.montoCalculado), 0);
    if (comision) {
      movimientos.push({
        clave: "comisiones",
        fecha: v.fechaVenta,
        monto: comision,
        titulo,
        detalle: v.costos.map((c) => c.concepto).join(", "),
        href,
      });
    }
  }

  for (const c of consignaciones) {
    const ganancia = Number(c.precioVentaReal) - Number(c.detalle.precioCosto);
    movimientos.push({
      clave: "consignaciones",
      fecha: c.fecha,
      monto: ((ganancia * 2) / 3) * c.cantidad,
      titulo: c.detalle.producto?.nombre ?? c.detalle.descripcion ?? "Producto en consignación",
      detalle: `${c.cantidad} u. · socio ${c.detalle.consignacion.socio.nombre} · 2/3 de la ganancia`,
      href: `/consignaciones/${c.detalle.consignacion.id}`,
    });
  }

  for (const c of compras) {
    movimientos.push({
      clave: "compras",
      fecha: c.fechaCompra,
      monto: totalCompra(c),
      titulo: `${c.proveedor.nombre} · ${c.producto.nombre}`,
      detalle: detalleCompra(c),
      href: `/inventario/compras/${c.id}/editar`,
    });
  }

  for (const g of gastos) {
    movimientos.push({
      clave: CLAVE_POR_TIPO_GASTO[g.tipoGasto],
      fecha: g.fechaGasto,
      monto: Number(g.monto),
      titulo: g.categoriaGasto,
      detalle: g.descripcion ?? undefined,
      href: `/gastos/${g.id}/editar`,
    });
  }

  return movimientos;
}

// Cashflow del año, mes a mes (índice 0 = enero).
export async function getCashflowAnual(anio: number): Promise<Cashflow> {
  const movimientos = await getMovimientos({ gte: new Date(Date.UTC(anio, 0, 1)), lt: new Date(Date.UTC(anio + 1, 0, 1)) });
  const cf = Object.fromEntries(
    [...FILAS_INGRESO, ...FILAS_EGRESO].map((f) => [f.clave, Array<number>(12).fill(0)])
  ) as Cashflow;
  for (const m of movimientos) cf[m.clave][m.fecha.getUTCMonth()] += m.monto;
  return cf;
}

// Movimientos de un período (sin desde/hasta = todo). Lo usa el detalle de Dashboard 2.
export function getMovimientosPeriodo(periodo: Periodo): Promise<Movimiento[]> {
  return getMovimientos(aRango(periodo));
}

// Totales de un período, por fila. Lo usa Dashboard 2.
export async function getTotalesPeriodo(periodo: Periodo): Promise<Record<ClaveFila, number>> {
  const movimientos = await getMovimientosPeriodo(periodo);
  const totales = Object.fromEntries([...FILAS_INGRESO, ...FILAS_EGRESO].map((f) => [f.clave, 0])) as Record<
    ClaveFila,
    number
  >;
  for (const m of movimientos) totales[m.clave] += m.monto;
  return totales;
}

// Costo de la mercadería vendida en el período (ventas, incluidas las internas), para la
// "Rentabilidad Neta sin stock" de Dashboard 2: a diferencia de Compras, no cuenta lo que se compró
// y sigue en stock. Mismo criterio que el Dashboard (lib/metrics.ts):
// - costo unitario guardado en la venta; si no lo tiene, el costo actual del producto;
// - producto de consignación (RECIBIMOS con venta): costo + 1/3 de la ganancia (lo que le toca al socio).
export async function getCostoMercaderiaVendida(periodo: Periodo): Promise<number> {
  const costos = await getCostosVendidos(periodo);
  return costos.reduce((acc, c) => acc + c.monto, 0);
}

// Costo de cada detalle vendido en el período, con la fecha de su venta.
async function getCostosVendidos(periodo: Periodo): Promise<{ fecha: Date; monto: number }[]> {
  const detalles = await prisma.detalleVenta.findMany({
    where: { venta: { fechaVenta: aRango(periodo) } },
    select: {
      cantidad: true,
      precioVentaUnitario: true,
      descuentoPorcentaje: true,
      precioCostoUnitario: true,
      venta: { select: { fechaVenta: true } },
      producto: { select: { precioCostoUnitario: true } },
      ventaConsignacion: { select: { detalle: { select: { precioCosto: true } } } },
    },
  });
  return detalles.map((d) => {
    if (d.ventaConsignacion) {
      const precioVenta = Number(d.precioVentaUnitario) * (1 - Number(d.descuentoPorcentaje ?? 0) / 100);
      const costo = Number(d.ventaConsignacion.detalle.precioCosto);
      return { fecha: d.venta.fechaVenta, monto: d.cantidad * (costo + (precioVenta - costo) / 3) };
    }
    return { fecha: d.venta.fechaVenta, monto: d.cantidad * Number(d.precioCostoUnitario ?? d.producto.precioCostoUnitario) };
  });
}

// Evolución del período para el gráfico de líneas de Dashboard 2: Ingresos, Egresos y Rentabilidad Neta
// sin stock (mismos cálculos que sus cuadros) por día, o por mes si el período pasa de 62 días.
// Días y meses en UTC, como el resto del Cashflow.
export type PuntoEvolucion = { etiqueta: string; ingresos: number; egresos: number; rentabilidadSinStock: number };
export async function getEvolucionPeriodo(periodo: { desde: Date; hasta: Date }): Promise<{
  agrupado: "dia" | "mes";
  puntos: PuntoEvolucion[];
}> {
  const [movimientos, costosVendidos] = await Promise.all([getMovimientosPeriodo(periodo), getCostosVendidos(periodo)]);
  const DIA = 24 * 60 * 60 * 1000;
  const agrupado = (periodo.hasta.getTime() - periodo.desde.getTime()) / DIA > 62 ? "mes" : "dia";
  const clave = (f: Date) => f.toISOString().slice(0, agrupado === "mes" ? 7 : 10);

  // Todos los días/meses del período, aunque no tengan movimientos (la línea no salta huecos).
  const puntos = new Map<string, { ingresos: number; egresos: number; compras: number; costoVendido: number }>();
  for (let t = periodo.desde.getTime(); t < periodo.hasta.getTime(); t += DIA) {
    const k = clave(new Date(t));
    if (!puntos.has(k)) puntos.set(k, { ingresos: 0, egresos: 0, compras: 0, costoVendido: 0 });
  }
  const esIngreso = new Set<ClaveFila>(FILAS_INGRESO.map((f) => f.clave));
  for (const m of movimientos) {
    const p = puntos.get(clave(m.fecha));
    if (!p) continue;
    if (esIngreso.has(m.clave)) p.ingresos += m.monto;
    else {
      p.egresos += m.monto;
      if (m.clave === "compras") p.compras += m.monto;
    }
  }
  for (const c of costosVendidos) {
    const p = puntos.get(clave(c.fecha));
    if (p) p.costoVendido += c.monto;
  }

  const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  return {
    agrupado,
    puntos: [...puntos].map(([k, p]) => ({
      etiqueta: agrupado === "mes" ? `${MESES[Number(k.slice(5, 7)) - 1]} ${k.slice(2, 4)}` : `${k.slice(8, 10)}/${k.slice(5, 7)}`,
      ingresos: p.ingresos,
      egresos: p.egresos,
      // Igual que el cuadro: ingresos − costo de lo vendido − egresos sin las compras.
      rentabilidadSinStock: p.ingresos - p.costoVendido - (p.egresos - p.compras),
    })),
  };
}

// Años para el filtro: desde el primer movimiento cargado hasta el año actual.
export async function getAniosCashflow(): Promise<number[]> {
  const [venta, compra, gasto] = await Promise.all([
    prisma.venta.aggregate({ _min: { fechaVenta: true } }),
    prisma.compra.aggregate({ _min: { fechaCompra: true } }),
    prisma.gasto.aggregate({ _min: { fechaGasto: true } }),
  ]);
  const actual = new Date().getUTCFullYear();
  const primeros = [venta._min.fechaVenta, compra._min.fechaCompra, gasto._min.fechaGasto]
    .filter((f): f is Date => f != null)
    .map((f) => f.getUTCFullYear());
  const desde = Math.min(actual, ...primeros);
  return Array.from({ length: actual - desde + 1 }, (_, i) => actual - i);
}

// Ventas del período con saldo sin cobrar: total − pagos ya acreditados, neto de costos de cobranza.
// Un pago cuenta como cobrado solo si tiene fecha de acreditación y esa fecha es hoy o anterior
// (día de Argentina). Los pagos sin fecha de acreditación o con fecha futura siguen pendientes.
// Costos de cobranza: el que está vinculado a un pago se descuenta de ese pago; los cargados a mano
// en la venta se reparten en proporción al importe (sobre el total de la venta), así a lo pendiente
// le toca solo la parte que le corresponde si la venta ya se cobró en parte.
export type PagoPendiente = { monto: number; fechaAcreditacion: Date | null; acreditado: boolean };
// Lo pendiente de una venta, partido por medio de pago y fecha de acreditación (para el resumen del
// detalle de Dashboard 2). Suman exactamente el pendiente de la venta:
// - cada pago registrado que todavía no se acreditó (fecha futura o sin fecha), con su medio;
// - lo que falta registrar (total − pagos registrados), con el medio cargado en la venta y sinPago.
// monto = bruto − comisión (los costos de cobranza que le tocan).
export type PartePendiente = {
  medioPago: string;
  fechaAcreditacion: Date | null;
  sinPago: boolean;
  bruto: number;
  comision: number;
  monto: number;
};
export type VentaPendiente = Omit<Movimiento, "clave"> & {
  interna: boolean;
  cliente: string;
  pagos: PagoPendiente[];
  partes: PartePendiente[];
};

const diaArgentina = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
// fechaAcreditacion se guarda como fecha sola (medianoche UTC), así que se compara el día tal cual.
const estaAcreditado = (fecha: Date | null, hoy: string) => fecha != null && fecha.toISOString().slice(0, 10) <= hoy;

export async function getVentasPendientesCobro(periodo: Periodo): Promise<VentaPendiente[]> {
  const ventas = await prisma.venta.findMany({
    where: { fechaVenta: aRango(periodo) },
    select: {
      id: true,
      fechaVenta: true,
      esVentaInterna: true,
      costoEnvio: true,
      cliente: { select: { nombre: true, apellido: true } },
      detalles: { select: { cantidad: true, precioVentaUnitario: true, descuentoPorcentaje: true } },
      medioPago: true,
      pagos: { select: { id: true, monto: true, fechaAcreditacion: true, medioPago: true }, orderBy: { fechaPago: "asc" } },
      costos: { select: { montoCalculado: true, pagoVentaId: true } },
    },
  });
  const hoy = diaArgentina.format(new Date());
  return ventas.flatMap((v) => {
    const total = totalDetalles(v.detalles) + Number(v.costoEnvio);
    const registrado = v.pagos.reduce((acc, p) => acc + Number(p.monto), 0);
    const pagado = v.pagos
      .filter((p) => estaAcreditado(p.fechaAcreditacion, hoy))
      .reduce((acc, p) => acc + Number(p.monto), 0);
    const sinAcreditar = registrado - pagado;
    const pendiente = total - pagado;
    if (pendiente <= 0.01) return [];
    const costosManuales = v.costos.filter((c) => c.pagoVentaId === null).reduce((acc, c) => acc + Number(c.montoCalculado), 0);
    const parte = (medioPago: string, fechaAcreditacion: Date | null, sinPago: boolean, bruto: number, vinculado: number) => {
      const comision = vinculado + (total > 0 ? (costosManuales * bruto) / total : 0);
      return { medioPago, fechaAcreditacion, sinPago, bruto, comision, monto: bruto - comision };
    };
    const partes: PartePendiente[] = v.pagos
      .filter((p) => !estaAcreditado(p.fechaAcreditacion, hoy))
      .map((p) =>
        parte(
          p.medioPago,
          p.fechaAcreditacion,
          false,
          Number(p.monto),
          v.costos.filter((c) => c.pagoVentaId === p.id).reduce((acc, c) => acc + Number(c.montoCalculado), 0)
        )
      );
    const sinRegistrar = total - registrado;
    if (sinRegistrar > 0.01) partes.push(parte(v.medioPago, null, true, sinRegistrar, 0));
    const comisionPendiente = partes.reduce((acc, p) => acc + p.comision, 0);
    return [
      {
        interna: v.esVentaInterna,
        cliente: nombreCliente(v.cliente),
        partes,
        pagos: v.pagos.map((p) => ({
          monto: Number(p.monto),
          fechaAcreditacion: p.fechaAcreditacion,
          acreditado: estaAcreditado(p.fechaAcreditacion, hoy),
        })),
        fecha: v.fechaVenta,
        monto: pendiente - comisionPendiente,
        titulo: `Venta #${v.id} · ${nombreCliente(v.cliente)}`,
        detalle:
          `Total $${pesos(total)} · acreditado $${pesos(pagado)}` +
          (sinAcreditar > 0.01 ? ` · registrado sin acreditar $${pesos(sinAcreditar)}` : "") +
          (comisionPendiente > 0.01 ? ` · costos de cobranza −$${pesos(comisionPendiente)}` : ""),
        href: `/ventas/${v.id}/editar`,
        medioPago: medioPagoVenta(v),
      },
    ];
  });
}

export type PendienteCobro = { monto: number; ventas: number };

export async function getPendientesCobro(periodo: Periodo): Promise<{ ventas: PendienteCobro; ventasInternas: PendienteCobro }> {
  const resultado = { ventas: { monto: 0, ventas: 0 }, ventasInternas: { monto: 0, ventas: 0 } };
  for (const v of await getVentasPendientesCobro(periodo)) {
    const fila = v.interna ? resultado.ventasInternas : resultado.ventas;
    fila.monto += v.monto;
    fila.ventas++;
  }
  return resultado;
}

// Compras de mercadería del período sin marcar como pagadas (cantidad × costo con descuento + envío).
// Los gastos no tienen estado de pago: se cargan ya pagados, así que no entran.
export type CompraImpaga = Omit<Movimiento, "clave"> & { proveedorId: number; proveedor: string };

export async function getComprasImpagas(periodo: Periodo, proveedorId?: number): Promise<CompraImpaga[]> {
  const compras = await prisma.compra.findMany({
    where: { fechaCompra: aRango(periodo), pagado: false, ...(proveedorId ? { proveedorId } : {}) },
    select: {
      id: true,
      fechaCompra: true,
      cantidad: true,
      precioCostoUnitario: true,
      descuentoPorcentaje: true,
      costoEnvio: true,
      proveedor: { select: { id: true, nombre: true } },
      producto: { select: { nombre: true } },
    },
  });
  return compras.map((c) => ({
    proveedorId: c.proveedor.id,
    proveedor: c.proveedor.nombre,
    fecha: c.fechaCompra,
    monto: totalCompra(c),
    titulo: `${c.proveedor.nombre} · ${c.producto.nombre}`,
    detalle: detalleCompra(c),
    href: `/inventario/compras/${c.id}/editar`,
  }));
}

// Egresos pendientes agrupados por proveedor, de mayor a menor.
export async function getEgresosPendientes(periodo: Periodo): Promise<{
  monto: number;
  compras: number;
  porProveedor: { proveedorId: number; proveedor: string; monto: number; compras: number }[];
}> {
  const compras = await getComprasImpagas(periodo);
  const porProveedor = new Map<number, { proveedorId: number; proveedor: string; monto: number; compras: number }>();
  for (const c of compras) {
    const fila = porProveedor.get(c.proveedorId) ?? { proveedorId: c.proveedorId, proveedor: c.proveedor, monto: 0, compras: 0 };
    fila.monto += c.monto;
    fila.compras++;
    porProveedor.set(c.proveedorId, fila);
  }
  return {
    monto: compras.reduce((acc, c) => acc + c.monto, 0),
    compras: compras.length,
    porProveedor: [...porProveedor.values()].sort((a, b) => b.monto - a.monto),
  };
}

// Serie mensual para el gráfico de Estadísticas, desde el primer movimiento hasta el mes actual (UTC,
// igual que el Cashflow). Mismos criterios que Dashboard 2:
// - ingresos / egresos: filas de ingreso y de egreso del cashflow; rentabilidad = ingresos − egresos.
// - pendientesCobro: lo que hoy falta cobrar (neto de costos de cobranza) de las ventas de ese mes,
//   incluidas las internas, igual que la tarjeta "Ingresos pendientes de cobro".
// - pendientesPago: compras de mercadería de ese mes sin marcar como pagadas.
export type MesSerie = {
  mes: string; // AAAA-MM
  ingresos: number;
  egresos: number;
  rentabilidad: number;
  pendientesCobro: number;
  pendientesPago: number;
};

export async function getSerieMensual(): Promise<MesSerie[]> {
  const [movimientos, ventasPendientes, comprasImpagas] = await Promise.all([
    getMovimientos({}),
    getVentasPendientesCobro({}),
    getComprasImpagas({}),
  ]);
  const claveMes = (d: Date) => d.toISOString().slice(0, 7);
  const esIngreso = new Set<string>(FILAS_INGRESO.map((f) => f.clave));

  const fechas = [...movimientos, ...ventasPendientes, ...comprasImpagas].map((m) => m.fecha.getTime());
  if (fechas.length === 0) return [];
  const ahora = new Date();
  const primero = new Date(Math.min(...fechas));
  const meses: string[] = [];
  const ultimo = claveMes(ahora);
  for (let d = new Date(Date.UTC(primero.getUTCFullYear(), primero.getUTCMonth(), 1)); claveMes(d) <= ultimo; d.setUTCMonth(d.getUTCMonth() + 1)) {
    meses.push(claveMes(d));
  }

  const serie = new Map<string, MesSerie>(
    meses.map((mes) => [mes, { mes, ingresos: 0, egresos: 0, rentabilidad: 0, pendientesCobro: 0, pendientesPago: 0 }])
  );
  for (const m of movimientos) {
    const fila = serie.get(claveMes(m.fecha));
    if (!fila) continue;
    if (esIngreso.has(m.clave)) fila.ingresos += m.monto;
    else fila.egresos += m.monto;
  }
  for (const v of ventasPendientes) {
    const fila = serie.get(claveMes(v.fecha));
    if (fila) fila.pendientesCobro += v.monto;
  }
  for (const c of comprasImpagas) {
    const fila = serie.get(claveMes(c.fecha));
    if (fila) fila.pendientesPago += c.monto;
  }
  for (const fila of serie.values()) fila.rentabilidad = fila.ingresos - fila.egresos;
  return [...serie.values()];
}
