"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/permissions";
import { registrarLog } from "@/lib/log";
import { crearCompraCore } from "@/lib/compras";
import { importarCostosMayoristaCore, type PosibleCodigoReasignado } from "@/lib/importar-costos-mayorista";
import { importarCostosKfCore } from "@/lib/importar-costos-kf";
import { Presentacion, UnidadMedida, TipoProductoMayorista } from "@prisma/client";

// Fecha de pago de la compra (YYYY-MM-DD): obligatoria si está pagada; si no está pagada, no se guarda.
function leerFechaPago(formData: FormData, pagado: boolean): Date | null {
  if (!pagado) return null;
  const valor = formData.get("fechaPago")?.toString().trim();
  if (!valor || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) throw new Error("Ingresá la fecha de pago.");
  return new Date(valor);
}

export async function crearCompra(formData: FormData) {
  const session = await requireAdmin("INVENTARIO");

  const proveedorIdRaw = formData.get("proveedorId")?.toString();
  const esProveedorNuevo = proveedorIdRaw === "nuevo";
  const proveedorNombre = formData.get("proveedorNombre")?.toString().trim();
  const proveedorDireccion = formData.get("proveedorDireccion")?.toString().trim() || null;
  const proveedorContacto = formData.get("proveedorContacto")?.toString().trim() || null;
  if (esProveedorNuevo && !proveedorNombre) throw new Error("Falta el nombre del proveedor.");
  if (!esProveedorNuevo && !proveedorIdRaw) throw new Error("Debe seleccionar un proveedor.");

  const costoEnvio = Number(formData.get("costoEnvio") || 0);
  const numeroPedido = formData.get("numeroPedido")?.toString().trim() || null;
  const facturado = formData.get("facturado") === "on";
  const numeroFactura = formData.get("numeroFactura")?.toString().trim() || null;
  const pagado = formData.get("pagado") === "on";
  const pagadoPorId = pagado && formData.get("pagadoPorId") ? Number(formData.get("pagadoPorId")) : null;
  const fechaPago = leerFechaPago(formData, pagado);
  const fechaCompraStr = formData.get("fechaCompra")?.toString();
  const fechaCompra = fechaCompraStr ? new Date(fechaCompraStr) : new Date();

  const skus = formData.getAll("itemSku").map((v) => v.toString().trim());
  const nombres = formData.getAll("itemNombre").map((v) => v.toString().trim());
  const cantidades = formData.getAll("itemCantidad").map((v) => Number(v));
  const precios = formData.getAll("itemPrecio").map((v) => Number(v));
  const descuentos = formData.getAll("itemDescuento").map((v) => Number(v) || 0);
  const marcas = formData.getAll("itemMarca").map((v) => v.toString().trim());
  const categorias = formData.getAll("itemCategoria").map((v) => v.toString().trim());
  const presentaciones = formData.getAll("itemPresentacion").map((v) => v.toString().trim());
  const unidades = formData.getAll("itemUnidadMedida").map((v) => v.toString().trim());
  const contenidos = formData.getAll("itemContenido").map((v) => Number(v));

  const items = skus
    .map((sku, i) => ({
      sku,
      nombre: nombres[i] || sku,
      cantidad: cantidades[i],
      precioLista: precios[i],
      descuentoPct: descuentos[i],
      precioCosto: precios[i] * (1 - descuentos[i] / 100),
      marca: marcas[i] || null,
      categoria: categorias[i] || null,
      presentacion: (presentaciones[i] || null) as Presentacion | null,
      unidadMedida: (unidades[i] || null) as UnidadMedida | null,
      contenido: contenidos[i] > 0 ? contenidos[i] : null,
    }))
    .filter((item) => item.sku && item.cantidad > 0 && item.precioLista >= 0);

  if (items.length === 0) throw new Error("Agregá al menos un producto.");

  await prisma.$transaction(async (tx) => {
    let proveedorId = proveedorIdRaw;
    if (esProveedorNuevo) {
      const proveedor = await tx.proveedor.create({
        data: { nombre: proveedorNombre!, direccion: proveedorDireccion, contacto: proveedorContacto },
      });
      proveedorId = String(proveedor.id);
    }

    const tipoDefault = await tx.tipoProducto.findFirst({ orderBy: { nombre: "asc" } });

    for (let i = 0; i < items.length; i++) {
      const item = items[i];

      // Buscar producto vinculado a este SKU de proveedor en el historial
      const historialItem = await tx.historialStockMayorista.findFirst({
        where: { sku: item.sku, proveedorId: Number(proveedorId) },
        select: { productoId: true },
      });
      let producto = historialItem?.productoId
        ? await tx.producto.findUnique({ where: { id: historialItem.productoId } })
        : null;

      if (!producto) {
        const skuInternoAuto = await siguienteSkuInterno(tx);
        producto = await tx.producto.create({
          data: {
            skuInterno: skuInternoAuto,
            nombre: item.nombre,
            marca: item.marca || "-",
            categoria: item.categoria || tipoDefault?.nombre || "General",
            presentacion: item.presentacion ?? ("BOLSA_CERRADA" as Presentacion),
            unidadMedida: item.unidadMedida ?? ("KILOGRAMOS" as UnidadMedida),
            contenido: item.contenido ?? 1,
            margenPorcentaje: 30,
            precioCostoUnitario: item.precioCosto,
            precioVenta: item.precioCosto * 1.3,
            stockActual: 0,
          },
        });
        // Vincular al historial
        await tx.historialStockMayorista.upsert({
          where: { proveedorId_sku: { proveedorId: Number(proveedorId), sku: item.sku } },
          update: { productoId: producto.id, skuInterno: producto.skuInterno, activo: true },
          create: {
            proveedorId: Number(proveedorId),
            sku: item.sku,
            nombre: item.nombre,
            precioCostoScraped: item.precioCosto,
            productoId: producto.id,
            skuInterno: producto.skuInterno,
          },
        });
      }

      await crearCompraCore(
        {
          proveedorId: Number(proveedorId),
          productoId: producto.id,
          cantidad: item.cantidad,
          precioCostoUnitario: item.precioCosto,
          descuentoPorcentaje: item.descuentoPct,
          costoEnvio: i === 0 ? costoEnvio : 0,
          numeroPedido,
          facturado,
          numeroFactura,
          pagado,
          pagadoPorId,
          fechaPago,
          fechaCompra,
          usuarioId: Number(session.user.id),
        },
        tx
      );
    }
  });

  revalidatePath("/inventario");
  revalidatePath("/");
  revalidatePath("/ventas/nueva");
  redirect("/inventario");
}

export async function actualizarItemMayorista(formData: FormData) {
  const session = await requireAdmin("INVENTARIO");

  const id = Number(formData.get("id"));
  if (!id) throw new Error("Item inválido.");

  const proveedorId = formData.get("proveedorId")?.toString();
  const nombre = formData.get("nombre")?.toString().trim() || null;
  const precioCostoScraped = Number(formData.get("precioCostoScraped"));
  const precioConDescuentoStr = formData.get("precioConDescuento")?.toString().trim();
  const precioConDescuento = precioConDescuentoStr ? Number(precioConDescuentoStr) : null;
  const tamanios = formData.get("tamanios")?.toString().trim() || null;
  const tipoProducto = formData.get("tipoProducto")?.toString().trim() || null;

  if (precioCostoScraped < 0) throw new Error("El precio no es válido.");

  // El campo skuInterno (mapeo manual) solo viene en el form cuando el item
  // todavía no está vinculado a un producto — si ya está vinculado, la
  // pantalla no lo muestra como editable y no hay que pisarlo con null.
  const itemActual = await prisma.historialStockMayorista.findUnique({
    where: { id },
    select: { productoId: true },
  });
  const skuInternoRaw = formData.get("skuInterno");
  const skuInterno =
    skuInternoRaw === null ? undefined : skuInternoRaw.toString().trim() || null;

  await prisma.historialStockMayorista.update({
    where: { id },
    data: {
      nombre,
      precioCostoScraped,
      precioConDescuento,
      tamanios,
      tipoProducto,
      ...(itemActual?.productoId ? {} : { skuInterno }),
    },
  });

  revalidatePath("/inventario/listas");
  revalidatePath("/inventario/compra");
  redirect(`/inventario/listas?proveedorId=${proveedorId}`);
}


export async function eliminarItemMayorista(formData: FormData) {
  const session = await requireAdmin("INVENTARIO");

  const proveedorId = Number(formData.get("proveedorId"));
  const sku = formData.get("sku")?.toString();
  if (!proveedorId || !sku) throw new Error("Item inválido.");

  await prisma.historialStockMayorista.deleteMany({
    where: { proveedorId, sku },
  });

  revalidatePath("/inventario/listas");
  revalidatePath("/inventario/compra");
}

export async function actualizarCompra(formData: FormData) {
  const session = await requireAdmin("INVENTARIO");

  const id = Number(formData.get("id"));
  if (!id) throw new Error("Compra inválida.");

  const proveedorId = Number(formData.get("proveedorId"));
  const cantidad = Number(formData.get("cantidad"));
  const precioListaUnitario = Number(formData.get("precioCostoUnitario"));
  const descuentoPorcentaje = Number(formData.get("descuentoPorcentaje") || 0);
  const costoEnvio = Number(formData.get("costoEnvio") || 0);
  const numeroPedido = formData.get("numeroPedido")?.toString().trim() || null;
  const facturado = formData.get("facturado") === "on";
  const numeroFactura = formData.get("numeroFactura")?.toString().trim() || null;
  const pagado = formData.get("pagado") === "on";
  const pagadoPorId = pagado && formData.get("pagadoPorId") ? Number(formData.get("pagadoPorId")) : null;
  const fechaPago = leerFechaPago(formData, pagado);

  if (!proveedorId) throw new Error("Debe seleccionar un proveedor.");
  if (!cantidad || cantidad <= 0) throw new Error("La cantidad debe ser mayor a 0.");
  if (precioListaUnitario < 0) throw new Error("El precio de costo no es válido.");
  if (descuentoPorcentaje < 0 || descuentoPorcentaje > 100) {
    throw new Error("El descuento debe estar entre 0 y 100.");
  }

  const itemSku = formData.get("itemSku")?.toString().trim() || null;
  let nuevoProductoId: number | null = null;

  if (itemSku) {
    // Buscar si ya existe en el catálogo vía historialStockMayorista
    const mayorItem = await prisma.historialStockMayorista.findFirst({
      where: { sku: itemSku, proveedorId },
      select: { productoId: true, nombre: true, tamanios: true, precioCostoScraped: true, precioConDescuento: true, tipoProducto: true },
    });

    if (mayorItem?.productoId) {
      nuevoProductoId = mayorItem.productoId;
    } else {
      // Crear el producto automáticamente con los datos de la lista
      const proveedor = await prisma.proveedor.findUniqueOrThrow({ where: { id: proveedorId } });
      const precioBase = Number(mayorItem?.precioConDescuento ?? mayorItem?.precioCostoScraped ?? precioListaUnitario);
      const nombre = [mayorItem?.nombre, mayorItem?.tamanios].filter(Boolean).join(" · ") || itemSku;
      const categoria = mayorItem?.tipoProducto ?? "Sin categorizar";
      const skuInternoAuto = await (async () => {
        const ultimo = await prisma.producto.findFirst({ where: {}, orderBy: { skuInterno: "desc" }, select: { skuInterno: true } });
        if (!ultimo?.skuInterno || !/^[A-Z]{2}\d{2}$/.test(ultimo.skuInterno)) return "AA00";
        const letras = ultimo.skuInterno.slice(0, 2);
        const num = parseInt(ultimo.skuInterno.slice(2), 10);
        if (num < 99) return `${letras}${String(num + 1).padStart(2, "0")}`;
        const nextLetras = letras[1] < "Z" ? letras[0] + String.fromCharCode(letras.charCodeAt(1) + 1) : String.fromCharCode(letras.charCodeAt(0) + 1) + "A";
        return `${nextLetras}00`;
      })();
      const nuevo = await prisma.producto.create({
        data: {
          skuInterno: skuInternoAuto,
          nombre,
          marca: proveedor.nombre,
          categoria,
          presentacion: "INDIVIDUAL",
          precioCostoUnitario: precioBase,
          precioVenta: precioBase * 1.3,
        },
      });
      nuevoProductoId = nuevo.id;
      await prisma.historialStockMayorista.updateMany({
        where: { sku: itemSku, proveedorId },
        data: { productoId: nuevo.id },
      });
    }
  }

  const precioCostoUnitario = precioListaUnitario * (1 - descuentoPorcentaje / 100);

  await prisma.$transaction(async (tx) => {
    const compra = await tx.compra.findUniqueOrThrow({ where: { id } });
    const productoFinalId = nuevoProductoId ?? compra.productoId;

    if (nuevoProductoId && nuevoProductoId !== compra.productoId) {
      // Revertir stock del producto original
      await tx.producto.update({
        where: { id: compra.productoId },
        data: { stockActual: { decrement: compra.cantidad } },
      });
      // Agregar stock y actualizar precio en el nuevo producto
      const nuevoProducto = await tx.producto.findUniqueOrThrow({ where: { id: nuevoProductoId } });
      const precioVenta = precioCostoUnitario * (1 + Number(nuevoProducto.margenPorcentaje) / 100);
      await tx.producto.update({
        where: { id: nuevoProductoId },
        data: { stockActual: { increment: cantidad }, precioCostoUnitario, precioVenta },
      });
    } else {
      // Mismo producto: ajustar delta y actualizar precio
      const producto = await tx.producto.findUniqueOrThrow({ where: { id: compra.productoId } });
      const deltaCantidad = cantidad - compra.cantidad;
      const precioVenta = precioCostoUnitario * (1 + Number(producto.margenPorcentaje) / 100);
      await tx.producto.update({
        where: { id: compra.productoId },
        data: { stockActual: { increment: deltaCantidad }, precioCostoUnitario, precioVenta },
      });
    }

    const productoFinal = await tx.producto.findUniqueOrThrow({ where: { id: productoFinalId } });

    await tx.compra.update({
      where: { id },
      data: {
        productoId: productoFinalId,
        proveedorId,
        cantidad,
        precioCostoUnitario,
        descuentoPorcentaje,
        costoEnvio,
        numeroPedido,
        facturado,
        numeroFactura,
        pagado,
        pagadoPorId,
        fechaPago,
      },
    });

    await registrarLog(tx, {
      usuarioId: Number(session.user.id),
      accion: "ACTUALIZAR",
      entidad: "COMPRA",
      entidadId: id,
      detalle: `${productoFinal.nombre} x${cantidad}`,
    });
  });

  revalidatePath("/inventario");
  revalidatePath("/inventario/compras");
  revalidatePath("/");
  revalidatePath("/ventas/nueva");
  redirect("/inventario/compras");
}

export async function eliminarCompra(formData: FormData) {
  const session = await requireAdmin("INVENTARIO");

  const id = Number(formData.get("id"));
  if (!id) throw new Error("Compra inválida.");

  await prisma.$transaction(async (tx) => {
    const compra = await tx.compra.findUniqueOrThrow({ where: { id }, include: { producto: true } });
    await tx.producto.update({
      where: { id: compra.productoId },
      data: { stockActual: { decrement: compra.cantidad } },
    });
    await tx.compra.delete({ where: { id } });

    await registrarLog(tx, {
      usuarioId: Number(session.user.id),
      accion: "ELIMINAR",
      entidad: "COMPRA",
      entidadId: id,
      detalle: `${compra.producto.nombre} x${compra.cantidad}`,
    });
  });

  revalidatePath("/inventario");
  revalidatePath("/inventario/compras");
  revalidatePath("/");
  revalidatePath("/ventas/nueva");
}

export async function eliminarProducto(formData: FormData) {
  const session = await requireAdmin("INVENTARIO");

  const id = Number(formData.get("id"));
  if (!id) throw new Error("Producto inválido.");

  await prisma.$transaction(async (tx) => {
    const producto = await tx.producto.findUniqueOrThrow({
      where: { id },
      include: {
        _count: { select: { compras: true, detalleVentas: true } },
      },
    });

    if (producto._count.compras > 0 || producto._count.detalleVentas > 0) {
      throw new Error(
        "No se puede eliminar un producto que tiene compras o ventas registradas."
      );
    }

    await tx.historialStockMayorista.updateMany({
      where: { productoId: id },
      data: { productoId: null },
    });

    await tx.producto.delete({ where: { id } });

    await registrarLog(tx, {
      usuarioId: Number(session.user.id),
      accion: "ELIMINAR",
      entidad: "PRODUCTO",
      entidadId: id,
      detalle: `${producto.nombre} (${producto.skuInterno})`,
    });
  });

  revalidatePath("/inventario");
  revalidatePath("/ventas/nueva");
}

export async function proximoSkuInterno(): Promise<string> {
  return siguienteSkuInterno(prisma);
}

// Genera el siguiente skuInterno correlativo (AA00 → AA01 → ... → ZZ99).
// Busca el máximo actual en la DB y devuelve el siguiente.
async function siguienteSkuInterno(tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]): Promise<string> {
  const ultimo = await tx.producto.findFirst({
    where: {},
    orderBy: { skuInterno: "desc" },
    select: { skuInterno: true },
  });

  if (!ultimo?.skuInterno || !/^[A-Z]{2}\d{2}$/.test(ultimo.skuInterno)) return "AA00";

  const letras = ultimo.skuInterno.slice(0, 2);
  const num = parseInt(ultimo.skuInterno.slice(2), 10);

  if (num < 99) return `${letras}${String(num + 1).padStart(2, "0")}`;

  // Incrementar letras
  const l2 = letras[1];
  const l1 = letras[0];
  if (l2 < "Z") return `${l1}${String.fromCharCode(l2.charCodeAt(0) + 1)}00`;
  if (l1 < "Z") return `${String.fromCharCode(l1.charCodeAt(0) + 1)}A00`;

  throw new Error("Se agotaron los SKU internos disponibles (ZZ99).");
}

export async function crearProducto(formData: FormData) {
  const session = await requireAdmin("INVENTARIO");

  const nombre = formData.get("nombre")?.toString().trim();
  const marca = formData.get("marca")?.toString().trim();
  const categoria = formData.get("categoria")?.toString().trim();
  const presentacion = formData.get("presentacion")?.toString() as Presentacion;
  const unidadMedida = formData.get("unidadMedida")?.toString() as UnidadMedida;
  const contenido = Number(formData.get("contenido") || 1);
  const margenPorcentaje = Number(formData.get("margenPorcentaje") || 30);
  const precioCostoUnitario = Number(formData.get("precioCostoUnitario") || 0);
  const stockActual = 0;

  if (!nombre || !marca || !categoria || !presentacion || !unidadMedida) {
    throw new Error("Faltan datos del producto.");
  }

  const proveedorId = Number(formData.get("proveedorId") || 0) || null;
  const skuProveedor = formData.get("skuProveedor")?.toString().trim() || null;
  const precioVenta = precioCostoUnitario * (1 + margenPorcentaje / 100);

  await prisma.$transaction(async (tx) => {
    const skuInternoAuto = await siguienteSkuInterno(tx);
    const producto = await tx.producto.create({
      data: { skuInterno: skuInternoAuto, nombre, marca, categoria, presentacion, unidadMedida, contenido, margenPorcentaje, precioCostoUnitario, precioVenta, stockActual },
    });

    if (!proveedorId || !skuProveedor) throw new Error("Proveedor y SKU proveedor son obligatorios.");
    await tx.historialStockMayorista.create({
      data: {
        productoId: producto.id,
        proveedorId,
        sku: skuProveedor,
        precioCostoScraped: precioCostoUnitario,
        activo: true,
        fechaImportacion: new Date(),
      },
    });

    await registrarLog(tx, {
      usuarioId: Number(session.user.id),
      accion: "CREAR",
      entidad: "PRODUCTO",
      entidadId: producto.id,
      detalle: `${nombre} (${skuInternoAuto})`,
    });
  });

  revalidatePath("/inventario");
  revalidatePath("/ventas/nueva");
  redirect("/inventario");
}

export async function reactivarProducto(formData: FormData) {
  await requireAdmin("INVENTARIO");
  const id = Number(formData.get("id"));
  if (!id) throw new Error("Producto inválido.");
  await prisma.producto.update({ where: { id }, data: { activo: true } });
  revalidatePath("/inventario");
}

export async function actualizarProducto(formData: FormData) {
  const session = await requireAdmin("INVENTARIO");

  const id = Number(formData.get("id"));
  if (!id) throw new Error("Producto inválido.");

  const nombre = formData.get("nombre")?.toString().trim();
  const marca = formData.get("marca")?.toString().trim();
  const categoria = formData.get("categoria")?.toString().trim();
  const presentacion = formData.get("presentacion")?.toString() as Presentacion;
  const unidadMedida = formData.get("unidadMedida")?.toString() as UnidadMedida;
  const contenido = Number(formData.get("contenido"));
  const margenPorcentaje = Number(formData.get("margenPorcentaje"));
  const precioCostoUnitario = Number(formData.get("precioCostoUnitario"));
  const tipoProductoMayoristaRaw = formData.get("tipoProductoMayorista")?.toString();
  const tipoProductoMayorista = tipoProductoMayoristaRaw
    ? (tipoProductoMayoristaRaw as TipoProductoMayorista)
    : null;

  if (!nombre || !marca || !categoria || !presentacion || !unidadMedida) {
    throw new Error("Faltan datos del producto.");
  }
  if (!contenido || contenido <= 0) throw new Error("El contenido debe ser mayor a 0.");
  if (margenPorcentaje < 0) throw new Error("El margen no es válido.");

  const precioVenta = precioCostoUnitario * (1 + margenPorcentaje / 100);

  await prisma.$transaction(async (tx) => {
    const prod = await tx.producto.update({
      where: { id },
      data: { nombre, marca, categoria, presentacion, unidadMedida, contenido, margenPorcentaje, precioCostoUnitario, precioVenta, tipoProductoMayorista },
    });

    await registrarLog(tx, {
      usuarioId: Number(session.user.id),
      accion: "ACTUALIZAR",
      entidad: "PRODUCTO",
      entidadId: id,
      detalle: `${nombre} (${prod.skuInterno})`,
    });
  });

  revalidatePath("/inventario");
  revalidatePath("/ventas/nueva");
  redirect("/inventario");
}

export async function crearProductoDesdeListaMayorista(formData: FormData) {
  const session = await requireAdmin("INVENTARIO");

  const listaItemId = Number(formData.get("listaItemId"));
  const proveedorId = Number(formData.get("proveedorId"));
  const nombre = formData.get("nombre")?.toString().trim();
  const marca = formData.get("marca")?.toString().trim();
  const categoria = formData.get("categoria")?.toString().trim();
  const presentacion = formData.get("presentacion")?.toString() as Presentacion;
  const unidadMedida = formData.get("unidadMedida")?.toString() as UnidadMedida;
  const contenido = Number(formData.get("contenido"));
  const margenPorcentaje = Number(formData.get("margenPorcentaje"));
  const precioCostoUnitario = Number(formData.get("precioCostoUnitario"));

  if (!nombre || !marca || !categoria || !presentacion || !unidadMedida) {
    throw new Error("Faltan datos del producto.");
  }
  if (!contenido || contenido <= 0) throw new Error("El contenido debe ser mayor a 0.");
  if (margenPorcentaje < 0) throw new Error("El margen no es válido.");
  if (!precioCostoUnitario || precioCostoUnitario <= 0) throw new Error("El precio de costo no es válido.");

  const precioVenta = precioCostoUnitario * (1 + margenPorcentaje / 100);

  await prisma.$transaction(async (tx) => {
    const skuInternoAuto = await siguienteSkuInterno(tx);
    const producto = await tx.producto.create({
      data: {
        skuInterno: skuInternoAuto,
        nombre,
        marca,
        categoria,
        presentacion,
        unidadMedida,
        contenido,
        margenPorcentaje,
        precioCostoUnitario,
        precioVenta,
        stockActual: 0,
      },
    });

    await tx.historialStockMayorista.updateMany({
      where: { id: listaItemId },
      data: { productoId: producto.id },
    });

    await registrarLog(tx, {
      usuarioId: Number(session.user.id),
      accion: "CREAR",
      entidad: "PRODUCTO",
      entidadId: producto.id,
      detalle: `${nombre} (${skuInternoAuto}) desde lista proveedor`,
    });
  });

  revalidatePath("/inventario");
  revalidatePath("/inventario/listas");
  revalidatePath("/ventas/nueva");
  redirect(`/inventario/listas?proveedorId=${proveedorId}`);
}

// Normaliza nombres para poder comparar "RC Urinary Care" con "RC URINARY CARE".
function normalizarNombre(s: string): string {
  // Descompone acentos (NFD) y descarta los caracteres de marca diacrítica
  // (rango Unicode 0x0300-0x036F) para que "Ñ"/"ñ" -> "n", "Ó" -> "O", etc.
  return s
    .normalize("NFD")
    .split("")
    .filter((c) => {
      const code = c.charCodeAt(0);
      return code < 0x0300 || code > 0x036f;
    })
    .join("")
    .toUpperCase()
    .trim()
    .replace(/\s+/g, " ");
}

export async function importarExcel(formData: FormData): Promise<
  | { total: number; actualizados: number; nuevos: number; sinPrecio: number }
  | { total: number; actualizados: number; nuevos: number; sinPrecio: number; posiblesReasignaciones: PosibleCodigoReasignado[] }
> {
  await requireAdmin("INVENTARIO");

  const file = formData.get("file") as File | null;
  if (!file || file.size === 0) throw new Error("Subí un archivo .xlsx o .csv");

  let proveedorId = formData.get("proveedorId")?.toString();
  if (proveedorId === "nuevo") {
    const nombre = formData.get("proveedorNombre")?.toString().trim();
    if (!nombre) throw new Error("Falta el nombre del proveedor.");
    const direccion = formData.get("proveedorDireccion")?.toString().trim() || null;
    const contacto = formData.get("proveedorContacto")?.toString().trim() || null;

    const proveedor = await prisma.proveedor.create({
      data: { nombre, direccion, contacto },
    });
    proveedorId = String(proveedor.id);
  }
  if (!proveedorId) throw new Error("Debe seleccionar un proveedor.");

  const buffer = Buffer.from(await file.arrayBuffer());

  const proveedor = await prisma.proveedor.findUnique({
    where: { id: Number(proveedorId) },
    select: { nombre: true },
  });
  // KF es un proveedor sin web (todo por excel, sin código propio, sin API):
  // su excel viene en un formato totalmente distinto al de mayoristas con
  // scraper (múltiples hojas, texto libre sin SKU), así que usa su propio
  // importador. Nunca actualiza el costo activo del Producto: KF es un
  // proveedor "de referencia"/backup de HYM, no la fuente de costo de la web.
  const esKf = proveedor?.nombre?.toUpperCase() === "KF";

  const resultado = esKf
    ? await importarCostosKfCore(buffer, Number(proveedorId))
    : await importarCostosMayoristaCore(buffer, file.name, Number(proveedorId));

  revalidatePath("/inventario");
  revalidatePath("/");
  revalidatePath("/ventas/nueva");

  return resultado;
}

export async function crearCombo(formData: FormData) {
  const session = await requireAdmin("INVENTARIO");

  const nombre = formData.get("nombre")?.toString().trim();
  const marca = formData.get("marca")?.toString().trim() || "Combo";
  const categoria = formData.get("categoria")?.toString().trim() || "Combos";
  const precioVenta = Number(formData.get("precioVenta") || 0);

  if (!nombre) throw new Error("Falta el nombre del combo.");
  if (!precioVenta || precioVenta <= 0) throw new Error("El precio de venta no es válido.");

  const productoIds = formData.getAll("componenteProductoId").map((v) => Number(v));
  const cantidades = formData.getAll("componenteCantidad").map((v) => Number(v) || 1);
  if (productoIds.length === 0 || productoIds.some((id) => !id)) {
    throw new Error("Agregá al menos un componente válido.");
  }

  await prisma.$transaction(async (tx) => {
    const skuInternoAuto = await siguienteSkuInterno(tx);

    const productosCosto = await tx.producto.findMany({
      where: { id: { in: productoIds } },
      select: { id: true, precioCostoUnitario: true },
    });
    const costoPorId = new Map(productosCosto.map((p) => [p.id, Number(p.precioCostoUnitario)]));
    const precioCostoUnitario = productoIds.reduce(
      (acc, id, i) => acc + (costoPorId.get(id) ?? 0) * cantidades[i],
      0
    );

    const combo = await tx.producto.create({
      data: {
        skuInterno: skuInternoAuto,
        nombre,
        marca,
        categoria,
        presentacion: "INDIVIDUAL",
        unidadMedida: "UNIDAD",
        contenido: 1,
        precioCostoUnitario,
        margenPorcentaje: precioCostoUnitario > 0 ? ((precioVenta - precioCostoUnitario) / precioCostoUnitario) * 100 : 0,
        precioVenta,
        stockActual: 0,
        esCombo: true,
        componentesCombo: {
          create: productoIds.map((productoId, i) => ({ productoId, cantidad: cantidades[i] })),
        },
      },
    });

    await registrarLog(tx, {
      usuarioId: Number(session.user.id),
      accion: "CREAR",
      entidad: "PRODUCTO",
      entidadId: combo.id,
      detalle: `Combo ${nombre} (${skuInternoAuto})`,
    });
  });

  revalidatePath("/inventario/combos");
  revalidatePath("/ventas/nueva");
  redirect("/inventario/combos");
}

export async function actualizarCombo(formData: FormData) {
  const session = await requireAdmin("INVENTARIO");

  const id = Number(formData.get("id"));
  if (!id) throw new Error("Combo inválido.");

  const nombre = formData.get("nombre")?.toString().trim();
  const precioVenta = Number(formData.get("precioVenta") || 0);
  if (!nombre) throw new Error("Falta el nombre del combo.");
  if (!precioVenta || precioVenta <= 0) throw new Error("El precio de venta no es válido.");

  const productoIds = formData.getAll("componenteProductoId").map((v) => Number(v));
  const cantidades = formData.getAll("componenteCantidad").map((v) => Number(v) || 1);
  if (productoIds.length === 0 || productoIds.some((pid) => !pid)) {
    throw new Error("Agregá al menos un componente válido.");
  }

  await prisma.$transaction(async (tx) => {
    const productosCosto = await tx.producto.findMany({
      where: { id: { in: productoIds } },
      select: { id: true, precioCostoUnitario: true },
    });
    const costoPorId = new Map(productosCosto.map((p) => [p.id, Number(p.precioCostoUnitario)]));
    const precioCostoUnitario = productoIds.reduce(
      (acc, pid, i) => acc + (costoPorId.get(pid) ?? 0) * cantidades[i],
      0
    );

    await tx.comboComponente.deleteMany({ where: { comboId: id } });
    const combo = await tx.producto.update({
      where: { id },
      data: {
        nombre,
        precioVenta,
        precioCostoUnitario,
        margenPorcentaje: precioCostoUnitario > 0 ? ((precioVenta - precioCostoUnitario) / precioCostoUnitario) * 100 : 0,
        componentesCombo: {
          create: productoIds.map((productoId, i) => ({ productoId, cantidad: cantidades[i] })),
        },
      },
    });

    await registrarLog(tx, {
      usuarioId: Number(session.user.id),
      accion: "ACTUALIZAR",
      entidad: "PRODUCTO",
      entidadId: id,
      detalle: `Combo ${nombre} (${combo.skuInterno})`,
    });
  });

  revalidatePath("/inventario/combos");
  revalidatePath("/ventas/nueva");
  redirect("/inventario/combos");
}
