import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { actualizarProducto, reactivarProducto } from "../../../actions";
import { agregarProveedorProducto, ajustarStockProducto, quitarProveedorProducto } from "./actions";
import { AgregarProveedorForm } from "./agregar-proveedor-form";
import { AjustarStockForm } from "./ajustar-stock-form";
import { PREFIJO_AJUSTE_STOCK } from "./ajuste-stock";

export default async function EditarProductoPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [producto, tipos, proveedores, itemsPorProveedor, ajustesStock] = await Promise.all([
    prisma.producto.findUnique({
      where: { id: Number(id) },
      include: {
        historialStock: {
          where: { activo: true },
          include: { proveedor: { select: { id: true, nombre: true } } },
          orderBy: { proveedor: { nombre: "asc" } },
        },
      },
    }),
    prisma.tipoProducto.findMany({ orderBy: { nombre: "asc" } }),
    prisma.proveedor.findMany({ orderBy: { nombre: "asc" } }),
    prisma.historialStockMayorista.findMany({
      where: { activo: true },
      select: {
        proveedorId: true,
        sku: true,
        nombre: true,
        precioCostoScraped: true,
        precioConDescuento: true,
      },
      orderBy: { sku: "asc" },
    }),
    prisma.logActividad.findMany({
      where: { entidad: "PRODUCTO", entidadId: Number(id), detalle: { startsWith: PREFIJO_AJUSTE_STOCK } },
      select: { id: true, fecha: true, detalle: true, usuario: { select: { nombre: true } } },
      orderBy: { fecha: "desc" },
      take: 5,
    }),
  ]);
  if (!producto) notFound();

  const proveedoresYaVinculados = new Set(producto.historialStock.map((h) => h.proveedorId).filter(Boolean) as number[]);
  const proveedoresDisponibles = proveedores.filter((p) => !proveedoresYaVinculados.has(p.id));

  return (
    <div className="space-y-6">
      <div>
        <Link href="/inventario" className="text-xs text-gray-400 hover:text-gray-600">← Inventario</Link>
        <h1 className="text-xl font-semibold text-gray-900 mt-1">Editar producto</h1>
      </div>

      {!producto.activo && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-orange-200 bg-orange-50 px-4 py-3">
          <p className="text-sm text-orange-700 font-medium">Este producto está inactivo y no aparece en el catálogo.</p>
          <form action={reactivarProducto}>
            <input type="hidden" name="id" value={producto.id} />
            <button type="submit" className="rounded-md bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-700">
              Reactivar
            </button>
          </form>
        </div>
      )}

      <form action={actualizarProducto} className="space-y-4 rounded-xl border border-gray-200 bg-white p-4">
        <input type="hidden" name="id" value={producto.id} />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="text-sm font-medium text-gray-700">SKU interno</label>
            <input defaultValue={producto.skuInterno ?? ""} readOnly className="w-full rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-sm font-mono text-gray-500 cursor-not-allowed" />
          </div>

          <div className="space-y-1">
            <label className="text-sm font-medium text-gray-700">Nombre</label>
            <input name="nombre" defaultValue={producto.nombre} required className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm" />
          </div>

          <div className="space-y-1">
            <label className="text-sm font-medium text-gray-700">Marca</label>
            <input name="marca" defaultValue={producto.marca} required className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm" />
          </div>

          <div className="space-y-1">
            <label className="text-sm font-medium text-gray-700">Categoría</label>
            <select name="categoria" defaultValue={producto.categoria} required className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm">
              {tipos.map((t) => (
                <option key={t.id} value={t.nombre}>{t.nombre}</option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-sm font-medium text-gray-700">Presentación</label>
            <select name="presentacion" defaultValue={producto.presentacion} required className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm">
              <option value="BOLSA_CERRADA">Bolsa Cerrada</option>
              <option value="CAJA_CERRADA">Caja Cerrada</option>
              <option value="INDIVIDUAL">Individual</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-sm font-medium text-gray-700">Contenido</label>
            <input name="contenido" type="number" step="0.01" min={0} defaultValue={producto.contenido.toString()} required className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm" />
          </div>

          <div className="space-y-1">
            <label className="text-sm font-medium text-gray-700">Unidad de medida</label>
            <select name="unidadMedida" defaultValue={producto.unidadMedida} required className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm">
              <option value="KILOGRAMOS">Kilogramos</option>
              <option value="GRAMOS">Gramos</option>
              <option value="LITROS">Litros</option>
              <option value="MILILITROS">Mililitros</option>
              <option value="UNIDAD">Unidad</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-sm font-medium text-gray-700">Precio costo unitario</label>
            <input name="precioCostoUnitario" type="number" step="0.01" min={0} defaultValue={producto.precioCostoUnitario.toString()} required className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm" />
          </div>

          <div className="space-y-1">
            <label className="text-sm font-medium text-gray-700">Margen sobre costo (%)</label>
            <input name="margenPorcentaje" type="number" step="0.01" min={0} defaultValue={producto.margenPorcentaje.toString()} required className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm" />
          </div>

          <div className="space-y-1">
            <label className="text-sm font-medium text-gray-700">Tipo (mayorista)</label>
            <select name="tipoProductoMayorista" defaultValue={producto.tipoProductoMayorista ?? ""} className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm">
              <option value="">— Sin asignar —</option>
              <option value="ALIMENTO_SECO">Alimento seco</option>
              <option value="ALIMENTO_HUMEDO">Alimento húmedo</option>
              <option value="SNACK">Snack</option>
              <option value="PIEDRAS">Piedras</option>
              <option value="ACCESORIOS">Accesorios</option>
              <option value="OTROS">Otros</option>
            </select>
          </div>
        </div>

        <button type="submit" className="w-full rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">
          Guardar cambios
        </button>
      </form>

      {/* Ajuste de stock */}
      <div className="rounded-xl border border-gray-200 bg-white p-4 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-gray-800">Ajuste de stock</h2>
          <p className="text-xs text-gray-500">
            Para corregir la cantidad después de un conteo. No genera compra ni gasto: solo queda registrado acá.
          </p>
        </div>
        <AjustarStockForm
          key={producto.stockActual}
          productoId={producto.id}
          stockActual={producto.stockActual}
          action={ajustarStockProducto}
        />
        {ajustesStock.length > 0 && (
          <div className="space-y-1 border-t border-gray-100 pt-3">
            <p className="text-xs font-medium text-gray-600">Últimos ajustes</p>
            {ajustesStock.map((a) => (
              <p key={a.id} className="text-xs text-gray-500">
                <span className="text-gray-400">
                  {a.fecha.toLocaleDateString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" })} · {a.usuario.nombre}:
                </span>{" "}
                {a.detalle?.slice(PREFIJO_AJUSTE_STOCK.length).trim()}
              </p>
            ))}
          </div>
        )}
      </div>

      {/* Proveedores */}
      <div className="rounded-xl border border-gray-200 bg-white p-4 space-y-4">
        <h2 className="text-sm font-semibold text-gray-800">Proveedores</h2>

        {producto.historialStock.length > 0 && (
          <div className="space-y-2">
            {producto.historialStock.map((h) => (
              <div key={h.id} className="flex items-center justify-between gap-3 rounded-lg border border-gray-100 bg-gray-50 px-3 py-2 text-sm">
                <div className="min-w-0">
                  <span className="block font-medium text-gray-800 sm:inline">{h.proveedor?.nombre ?? "—"}</span>
                  <span className="text-gray-500 font-mono text-xs sm:ml-3">{h.sku}</span>
                  <span className="ml-3 text-gray-600">
                    ${Number(h.precioConDescuento ?? h.precioCostoScraped).toLocaleString("es-AR")}
                  </span>
                </div>
                <form action={quitarProveedorProducto} className="shrink-0">
                  <input type="hidden" name="historialId" value={h.id} />
                  <input type="hidden" name="productoId" value={producto.id} />
                  <button type="submit" className="text-xs text-red-500 hover:text-red-700">
                    Quitar
                  </button>
                </form>
              </div>
            ))}
          </div>
        )}

        {proveedoresDisponibles.length > 0 && (
          <AgregarProveedorForm
            productoId={producto.id}
            proveedores={proveedoresDisponibles}
            itemsPorProveedor={itemsPorProveedor
              .filter((i) => i.proveedorId !== null)
              .map((i) => ({
                proveedorId: i.proveedorId!,
                sku: i.sku,
                nombre: i.nombre ?? "",
                precio: Number(i.precioConDescuento ?? i.precioCostoScraped),
              }))}
            action={agregarProveedorProducto}
          />
        )}
      </div>
    </div>
  );
}
