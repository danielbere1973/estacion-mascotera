import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { EditorCompraForm } from "./editar-compra-form";

export default async function EditarCompraPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const [compra, proveedores, mayoristaItems, usuarios] = await Promise.all([
    prisma.compra.findUnique({
      where: { id: Number(id) },
      include: { producto: { select: { id: true, skuInterno: true, nombre: true } } },
    }),
    prisma.proveedor.findMany({ orderBy: { nombre: "asc" } }),
    prisma.historialStockMayorista.findMany({
      orderBy: [{ proveedorId: "asc" }, { nombre: "asc" }],
      select: {
        proveedorId: true,
        sku: true,
        nombre: true,
        tamanios: true,
        precioCostoScraped: true,
        precioConDescuento: true,
        productoId: true,
      },
      distinct: ["proveedorId", "sku"],
    }),
    prisma.usuario.findMany({
      where: { activo: true },
      orderBy: [{ apellido: "asc" }, { nombre: "asc" }],
      select: { id: true, nombre: true, apellido: true },
    }),
  ]);

  if (!compra) notFound();

  const descuento = Number(compra.descuentoPorcentaje);
  const precioCosto = Number(compra.precioCostoUnitario);
  const precioListaUnitario = descuento < 100 ? precioCosto / (1 - descuento / 100) : precioCosto;

  return (
    <div className="space-y-4">
      <div>
        <Link href="/inventario/compras" className="text-xs text-gray-400 hover:text-gray-600">← Compras</Link>
        <h1 className="text-xl font-semibold text-gray-900 mt-1">Editar compra #{compra.id}</h1>
      </div>
      <EditorCompraForm
        compra={{
          id: compra.id,
          productoId: compra.productoId,
          productoSku: compra.producto.skuInterno,
          productoNombre: compra.producto.nombre,
          proveedorId: compra.proveedorId,
          cantidad: compra.cantidad,
          precioListaUnitario,
          descuentoPorcentaje: compra.descuentoPorcentaje.toString(),
          costoEnvio: (compra.costoEnvio ?? 0).toString(),
          numeroPedido: compra.numeroPedido,
          facturado: compra.facturado,
          numeroFactura: compra.numeroFactura,
          pagado: compra.pagado,
          pagadoPorId: compra.pagadoPorId,
          fechaPago: compra.fechaPago ? compra.fechaPago.toISOString().slice(0, 10) : "",
        }}
        proveedores={proveedores}
        usuarios={usuarios}
        mayoristaItems={mayoristaItems.map((i) => ({
          proveedorId: i.proveedorId ?? 0,
          sku: i.sku,
          nombre: i.nombre ?? null,
          tamanios: i.tamanios ?? null,
          precioCostoScraped: i.precioCostoScraped.toString(),
          precioConDescuento: i.precioConDescuento?.toString() ?? null,
          productoId: i.productoId ?? null,
        }))}
      />
    </div>
  );
}
