// Campos de la tabla dinámica de pendientes de cobro (Dashboard 2). Los usa la tabla (en el
// navegador) y la página de composición de un valor (en el servidor), así filtran igual.

// Un pedacito de lo pendiente de cobro de una venta (mismo desglose que el resumen fijo).
// Las fechas vienen como "AAAA-MM-DD" (o null) para poder pasarlas del servidor.
export type RegistroPendiente = {
  venta: string;
  cliente: string;
  fechaVenta: string;
  medioPago: string;
  fechaAcreditacion: string | null;
  sinPago: boolean;
  bruto: number;
  comision: number; // costos de cobranza que le tocan
  monto: number; // neto: bruto − comisión
  href?: string; // link a la venta
};

// Valor de un campo para agrupar: clave para ordenar y texto para mostrar. Las claves con prefijo
// "~" (sin fecha / sin pago) quedan al final al ordenar.
export type Valor = { clave: string; label: string };

const ddmmaa = (iso: string) => iso.split("-").reverse().join("/");
const MESES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
const mesLabel = (iso: string) => `${MESES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

const sinFechaAcred = (r: RegistroPendiente): Valor =>
  r.sinPago ? { clave: "~2", label: "Sin pago registrado" } : { clave: "~1", label: "Sin fecha de acreditación" };

export const CAMPOS = {
  medio: { label: "Medio de pago", valor: (r: RegistroPendiente): Valor => ({ clave: r.medioPago || "Sin medio", label: r.medioPago || "Sin medio" }) },
  acreditacion: {
    label: "Fecha de acreditación",
    valor: (r: RegistroPendiente): Valor =>
      r.fechaAcreditacion && !r.sinPago ? { clave: r.fechaAcreditacion, label: ddmmaa(r.fechaAcreditacion) } : sinFechaAcred(r),
  },
  mesAcreditacion: {
    label: "Mes de acreditación",
    valor: (r: RegistroPendiente): Valor =>
      r.fechaAcreditacion && !r.sinPago ? { clave: r.fechaAcreditacion.slice(0, 7), label: mesLabel(r.fechaAcreditacion) } : sinFechaAcred(r),
  },
  estado: {
    label: "Estado",
    valor: (r: RegistroPendiente): Valor =>
      r.sinPago
        ? { clave: "3", label: "Sin pago registrado" }
        : r.fechaAcreditacion
          ? { clave: "1", label: "A acreditar" }
          : { clave: "2", label: "Sin fecha de acreditación" },
  },
  cliente: { label: "Cliente", valor: (r: RegistroPendiente): Valor => ({ clave: r.cliente, label: r.cliente }) },
  venta: { label: "Venta", valor: (r: RegistroPendiente): Valor => ({ clave: r.venta, label: r.venta }) },
  fechaVenta: { label: "Fecha de venta", valor: (r: RegistroPendiente): Valor => ({ clave: r.fechaVenta, label: ddmmaa(r.fechaVenta) }) },
  mesVenta: { label: "Mes de venta", valor: (r: RegistroPendiente): Valor => ({ clave: r.fechaVenta.slice(0, 7), label: mesLabel(r.fechaVenta) }) },
} as const;

export type Campo = keyof typeof CAMPOS;
export const NINGUNO = "";
export type Medida = "importe" | "cantidad";

export function valoresOrdenados(registros: RegistroPendiente[], campo: Campo | typeof NINGUNO): Valor[] {
  if (!campo) return [{ clave: "", label: "Total" }];
  const porClave = new Map<string, Valor>();
  for (const r of registros) {
    const v = CAMPOS[campo].valor(r);
    porClave.set(v.clave, v);
  }
  return [...porClave.values()].sort((a, b) => a.clave.localeCompare(b.clave, "es", { numeric: true, sensitivity: "base" }));
}


export const esCampo = (c: string | undefined): c is Campo => !!c && Object.hasOwn(CAMPOS, c);

// Registros a partir de las ventas pendientes: una línea por cada parte de lo pendiente.
const aDia = (d: Date) => d.toISOString().slice(0, 10);
export function registrosPendientes(
  ventas: {
    titulo: string;
    cliente?: string;
    fecha: Date;
    href?: string;
    partes?: { medioPago: string; fechaAcreditacion: Date | null; sinPago: boolean; bruto: number; comision: number; monto: number }[];
  }[]
): RegistroPendiente[] {
  return ventas.flatMap((v) =>
    (v.partes ?? []).map((p) => ({
      venta: v.titulo,
      cliente: v.cliente ?? "",
      fechaVenta: aDia(v.fecha),
      medioPago: p.medioPago,
      fechaAcreditacion: p.fechaAcreditacion ? aDia(p.fechaAcreditacion) : null,
      sinPago: p.sinPago,
      bruto: p.bruto,
      comision: p.comision,
      monto: p.monto,
      href: v.href,
    }))
  );
}
