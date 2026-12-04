import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { actualizarVenta, agregarPagoVenta, editarPagoVenta, eliminarPagoVenta } from "../../actions";
import { EditarVentaItems } from "./editar-venta-items";
import { CostosVenta } from "../../costos-venta";
import { FacturadoField } from "@/components/facturado-field";
import { PagosVenta } from "@/components/pagos-venta";
import { calcularTotalACobrar } from "@/lib/ventas";

export default async function EditarVentaPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const [venta, productos, itemsConsignados, usuarios, mediosPago, clientes] = await Promise.all([
    prisma.venta.findUnique({
      where: { id: Number(id) },
      include: {
        cliente: true,
        detalles: { include: { producto: { select: { skuInterno: true, nombre: true } } } },
        costos: true,
        pagos: { include: { cobradoPor: { select: { nombre: true, apellido: true } } }, orderBy: { fechaPago: "asc" } },
      },
    }),
    prisma.producto.findMany({
      where: { activo: true },
      orderBy: { nombre: "asc" },
      select: { id: true, skuInterno: true, nombre: true, precioVenta: true, stockActual: true },
    }),
    prisma.detalleConsignacion.findMany({
      where: {
        productoId: { not: null },
        consignacion: { direccion: "RECIBIMOS", estado: "ABIERTA" },
      },
      include: { consignacion: { include: { socio: true } } },
    }),
    prisma.usuario.findMany({
      where: { activo: true },
      orderBy: [{ apellido: "asc" }, { nombre: "asc" }],
      select: { id: true, nombre: true, apellido: true },
    }),
    prisma.medioPago.findMany({
      where: { activo: true },
      orderBy: { nombre: "asc" },
    }),
    prisma.cliente.findMany({
      orderBy: [{ nombre: "asc" }, { apellido: "asc" }],
      select: { id: true, nombre: true, apellido: true },
    }),
  ]);

  if (!venta) notFound();

  const detalles = venta.detalles.map((d) => ({
    id: d.id,
    productoId: d.productoId,
    productoSku: d.producto.skuInterno,
    productoNombre: d.producto.nombre,
    cantidad: d.cantidad,
    precioVentaUnitario: d.precioVentaUnitario.toString(),
    descuentoPorcentaje: d.descuentoPorcentaje.toString(),
  }));

  const consignadosPorProducto = new Map<
    number,
    { detalleConsignacionId: number; consignacionId: number; socioNombre: string; disponible: number; precioPiso: string }[]
  >();
  for (const item of itemsConsignados) {
    const disponible = item.cantidad - item.cantidadVendida;
    if (disponible <= 0 || !item.productoId) continue;
    const lista = consignadosPorProducto.get(item.productoId) ?? [];
    lista.push({
      detalleConsignacionId: item.id,
      consignacionId: item.consignacionId,
      socioNombre: item.consignacion.socio.nombre,
      disponible,
      precioPiso: item.precioPiso.toString(),
    });
    consignadosPorProducto.set(item.productoId, lista);
  }

  const productosPlain = productos.map((p) => ({
    ...p,
    precioVenta: p.precioVenta.toString(),
    consignados: consignadosPorProducto.get(p.id) ?? [],
  }));

  const costosIniciales = venta.costos
    .filter((c) => c.pagoVentaId === null)
    .map((c) => ({
      concepto: c.concepto,
      esPorcentaje: c.esPorcentaje,
      valor: c.valor.toString(),
      incluyeEnvio: c.incluyeEnvio,
    }));

  const totalACobrar = calcularTotalACobrar(
    venta.detalles.map((d) => ({
      cantidad: d.cantidad,
      precioVentaUnitario: Number(d.precioVentaUnitario),
      descuentoPorcentaje: Number(d.descuentoPorcentaje),
    })),
    Number(venta.costoEnvio)
  );

  // Comisión de la venta: suma de los costos de cobranza guardados.
  const comisionTotal = venta.costos.reduce((acc, c) => acc + Number(c.montoCalculado), 0);

  const pagosPlain = venta.pagos.map((p) => ({
    id: p.id,
    monto: p.monto.toString(),
    medioPago: p.medioPago,
    fechaPago: p.fechaPago,
    fechaAcreditacion: p.fechaAcreditacion,
    descripcion: p.descripcion,
    cobradoPorId: p.cobradoPorId,
    cobradoPor: p.cobradoPor,
  }));

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold text-gray-900">Editar venta</h1>

      <form action={actualizarVenta} className="space-y-4 rounded-xl border border-gray-200 bg-white p-4">
        <input type="hidden" name="id" value={venta.id} />

        <div className="space-y-1">
          <label className="text-sm font-medium text-gray-700">Cliente</label>
          <select
            name="clienteId"
            required
            defaultValue={venta.clienteId}
            className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
          >
            {clientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre} {c.apellido}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="text-sm font-medium text-gray-700">Fecha de venta</label>
            <input
              type="date"
              name="fechaVenta"
              defaultValue={new Date(venta.fechaVenta).toISOString().split("T")[0]}
              required
              className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="space-y-1">
            <label className="text-sm font-medium text-gray-700">Canal de venta</label>
            <select
              name="canalVenta"
              required
              defaultValue={venta.canalVenta}
              className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            >
              <option value="TIENDANUBE">Tiendanube</option>
              <option value="WHATSAPP">WhatsApp</option>
              <option value="TELEFONO">Teléfono</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-sm font-medium text-gray-700">Medio de pago</label>
            <select
              name="medioPago"
              required
              defaultValue={venta.medioPago}
              className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            >
              {!mediosPago.some((m) => m.nombre === venta.medioPago) && (
                <option value={venta.medioPago}>{venta.medioPago}</option>
              )}
              {mediosPago.map((m) => (
                <option key={m.id} value={m.nombre}>{m.nombre}</option>
              ))}
            </select>
          </div>
        </div>

        <label className="flex items-center gap-2 cursor-pointer select-none">
          <input
            type="checkbox"
            name="esVentaInterna"
            defaultChecked={venta.esVentaInterna}
            className="h-4 w-4 rounded border-gray-300 text-blue-600"
          />
          <span className="text-sm font-medium text-gray-700">Venta interna (no cuenta en rentabilidad)</span>
        </label>

        <div className="space-y-1">
          <label className="text-sm font-medium text-gray-700">Descripción (opcional)</label>
          <textarea
            name="descripcion"
            rows={2}
            defaultValue={venta.descripcion ?? ""}
            className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            placeholder="Notas sobre la venta..."
          />
        </div>

        <EditarVentaItems detalles={detalles} productos={productosPlain} />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="text-sm font-medium text-gray-700">Costo de envío</label>
            <input
              type="number"
              name="costoEnvio"
              min={0}
              step="0.01"
              defaultValue={venta.costoEnvio.toString()}
              className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="sm:col-span-2">
            <FacturadoField defaultFacturado={venta.facturado} defaultNumero={venta.numeroFactura ?? ""} />
          </div>
        </div>

        <CostosVenta costosIniciales={costosIniciales} />

        <button
          type="submit"
          className="w-full rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
        >
          Guardar cambios
        </button>
      </form>

      <PagosVenta
        ventaId={venta.id}
        pagos={pagosPlain}
        totalACobrar={totalACobrar}
        comisionTotal={comisionTotal}
        usuarios={usuarios}
        mediosPago={mediosPago}
        agregarPagoVenta={agregarPagoVenta}
        editarPagoVenta={editarPagoVenta}
        eliminarPagoVenta={eliminarPagoVenta}
      />
    </div>
  );
}
