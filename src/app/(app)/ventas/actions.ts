"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/permissions";
import { registrarLog } from "@/lib/log";
import { crearVentaCore, eliminarVentaCore, calcularMontoCosto, calcularTotalACobrar, agregarPagoVentaCore, eliminarPagoVentaCore } from "@/lib/ventas";
import {
  registrarPendientesCompra,
  moverOCrearTarjetaCompraMayorista,
  crearTarjetaIngresoOrden,
} from "@/lib/compras-mayoristas";
import { ejecutarCorteCompraHym } from "@/lib/corte-compras-hym";
import { sendTelegramMessage } from "@/lib/telegram";
import { CanalVenta } from "@prisma/client";

// Los IDs de venta pueden ser 0 (la venta #0 existe), así que no alcanza con `!id`.
function parseVentaId(valor: FormDataEntryValue | null): number | null {
  const texto = valor?.toString().trim();
  if (!texto) return null;
  const n = Number(texto);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

function parseCostos(formData: FormData) {
  const conceptos = formData.getAll("costoConcepto").map((v) => v.toString().trim());
  const modos = formData.getAll("costoModo").map((v) => v.toString());
  const valores = formData.getAll("costoValor").map((v) => Number(v) || 0);
  const incluyeEnvios = formData.getAll("costoIncluyeEnvio").map((v) => v.toString());

  return conceptos
    .map((concepto, i) => ({
      concepto,
      esPorcentaje: modos[i] === "PORCENTAJE",
      valor: valores[i],
      incluyeEnvio: incluyeEnvios[i] === "on",
    }))
    .filter((c) => c.concepto && c.valor);
}

export async function crearVenta(formData: FormData) {
  const session = await requireAdmin();

  let clienteId = formData.get("clienteId")?.toString();

  // Alta de cliente nuevo en el mismo formulario
  if (clienteId === "nuevo") {
    const nombre = formData.get("clienteNombre")?.toString().trim();
    const apellido = formData.get("clienteApellido")?.toString().trim();
    const direccion = formData.get("clienteDireccion")?.toString().trim();
    const telefono = formData.get("clienteTelefono")?.toString().trim();
    const email = formData.get("clienteEmail")?.toString().trim();

    if (!nombre || !apellido || !direccion || !telefono) {
      throw new Error("Faltan datos del cliente nuevo.");
    }

    const cliente = await prisma.cliente.create({
      data: { nombre, apellido, direccion, telefono, email: email || null },
    });
    clienteId = String(cliente.id);
  }

  if (!clienteId) throw new Error("Debe seleccionar un cliente.");

  const canalVenta = formData.get("canalVenta")?.toString() as CanalVenta;
  const medioPago = formData.get("medioPago")?.toString().trim();
  const costoEnvio = Number(formData.get("costoEnvio") || 0);
  const facturado = formData.get("facturado") === "on";
  const esVentaInterna = formData.get("esVentaInterna") === "on";
  const descripcion = formData.get("descripcion")?.toString().trim() || null;
  const numeroFactura = formData.get("numeroFactura")?.toString().trim() || null;
  const vendidoPorId = formData.get("vendidoPorId") ? Number(formData.get("vendidoPorId")) : null;
  const cobrado = formData.get("cobrado") === "on";
  const cobradoPorId = cobrado && formData.get("cobradoPorId") ? Number(formData.get("cobradoPorId")) : null;
  const fechaVentaStr = formData.get("fechaVenta")?.toString();
  const fechaVenta = fechaVentaStr ? new Date(fechaVentaStr) : new Date();
  const fechaAcreditacionRaw = formData.get("fechaAcreditacion")?.toString().trim() || null;
  const fechaAcreditacion = fechaAcreditacionRaw ? new Date(fechaAcreditacionRaw) : null;

  if (!canalVenta || !medioPago) throw new Error("Faltan datos de la venta.");

  const productoIds = formData.getAll("productoId").map((v) => Number(v));
  const cantidades = formData.getAll("cantidad").map((v) => Number(v));
  const precios = formData.getAll("precioVentaUnitario").map((v) => Number(v));
  const descuentos = formData.getAll("descuentoPorcentaje").map((v) => Number(v) || 0);
  const detalleConsignacionIds = formData.getAll("detalleConsignacionId").map((v) => v.toString());

  const items = productoIds
    .map((productoId, i) => ({
      productoId,
      cantidad: cantidades[i],
      descuentoPorcentaje: descuentos[i],
      // Precio bruto del producto: la rentabilidad se calcula sobre este valor,
      // sin restar descuentos por medio de pago (ej: efectivo).
      precioVentaUnitario: precios[i],
      detalleConsignacionId: detalleConsignacionIds[i] ? Number(detalleConsignacionIds[i]) : null,
    }))
    .filter((item) => item.productoId && item.cantidad > 0);

  if (items.length === 0) throw new Error("Agregá al menos un producto.");

  const costos = parseCostos(formData);
  const clienteIdNum = Number(clienteId);

  const resultado = await prisma.$transaction(async (tx) => {
    const venta = await crearVentaCore(
      {
        clienteId: clienteIdNum,
        canalVenta,
        medioPago,
        costoEnvio,
        facturado,
        esVentaInterna,
        descripcion,
        numeroFactura,
        fechaVenta,
        fechaAcreditacion,
        vendidoPorId,
        cobrado,
        cobradoPorId,
        usuarioId: Number(session.user.id),
        items,
        costos,
      },
      tx
    );

    if (cobrado) {
      const totalACobrar = calcularTotalACobrar(items, costoEnvio);
      await agregarPagoVentaCore(
        venta.ventaId,
        { monto: totalACobrar, medioPago, fechaAcreditacion, cobradoPorId },
        Number(session.user.id),
        tx
      );
    }

    const { huboPendienteHym, sinMapeoHym, conMapeoHym } = await registrarPendientesCompra(tx, venta.productosStockNegativo);

    const cliente = await tx.cliente.findUniqueOrThrow({ where: { id: clienteIdNum } });
    const tituloTarjeta = `Venta a ${cliente.nombre} ${cliente.apellido}`;
    if (huboPendienteHym) {
      await moverOCrearTarjetaCompraMayorista(tx, {
        ventaId: venta.ventaId,
        clienteId: clienteIdNum,
        titulo: tituloTarjeta,
      });
    } else {
      await crearTarjetaIngresoOrden(tx, {
        ventaId: venta.ventaId,
        clienteId: clienteIdNum,
        titulo: tituloTarjeta,
      });
    }

    return { sinMapeoHym, conMapeoHym, huboPendienteHym, ventaId: venta.ventaId };
  });

  const cliente = await prisma.cliente.findUniqueOrThrow({ where: { id: clienteIdNum } });

  const productosVendidos = await prisma.producto.findMany({
    where: { id: { in: items.map((i) => i.productoId) } },
    select: { id: true, nombre: true },
  });
  const nombrePorProductoId = new Map(productosVendidos.map((p) => [p.id, p.nombre]));
  const detalleItems = items
    .map((i) => `${i.cantidad}x ${nombrePorProductoId.get(i.productoId) ?? "producto"}`)
    .join(", ");

  const avisoStockManual = resultado.huboPendienteHym
    ? `\n\n⚠️ ${resultado.conMapeoHym.join(", ")} se quedó sin stock — ya arrancó la compra automática a HYM, te aviso cuando esté confirmada.`
    : "";
  await sendTelegramMessage(
    `🧾 Venta cargada: #${resultado.ventaId} — ${cliente.nombre} ${cliente.apellido}\n${detalleItems}${avisoStockManual}`
  );

  if (resultado.huboPendienteHym) {
    ejecutarCorteCompraHym().catch((error) =>
      console.error("crearVenta: error disparando corte de compras HYM inmediato", error)
    );
  }

  if (resultado.sinMapeoHym.length > 0) {
    await sendTelegramMessage(
      `⚠️ ${resultado.sinMapeoHym.join(", ")} se quedó sin stock y no tiene proveedor mayorista cargado — hay que reponerlo a mano.`
    );
  }

  revalidatePath("/ventas");
  revalidatePath("/inventario");
  revalidatePath("/");
  revalidatePath("/tablero-control");
  redirect("/ventas");
}

export async function actualizarVenta(formData: FormData) {
  const session = await requireAdmin();

  const id = parseVentaId(formData.get("id"));
  if (id === null) throw new Error("Venta inválida.");

  const canalVenta = formData.get("canalVenta")?.toString() as CanalVenta;
  const medioPago = formData.get("medioPago")?.toString().trim();
  const costoEnvio = Number(formData.get("costoEnvio") || 0);
  const facturado = formData.get("facturado") === "on";
  const esVentaInterna = formData.get("esVentaInterna") === "on";
  const descripcion = formData.get("descripcion")?.toString().trim() || null;
  const numeroFactura = formData.get("numeroFactura")?.toString().trim() || null;
  const fechaVentaStr = formData.get("fechaVenta")?.toString().trim();
  const fechaVenta = fechaVentaStr ? new Date(fechaVentaStr) : undefined;

  if (!canalVenta || !medioPago) throw new Error("Faltan datos de la venta.");

  const clienteIdNuevo = Number(formData.get("clienteId")) || null;

  const detalleIdsRaw = formData.getAll("detalleId").map((v) => v.toString());
  const productoIdsRaw = formData.getAll("productoId").map((v) => v.toString());
  const cantidades = formData.getAll("cantidad").map((v) => Number(v));
  const precios = formData.getAll("precioVentaUnitario").map((v) => Number(v));
  const descuentos = formData.getAll("descuentoPorcentaje").map((v) => Number(v) || 0);
  const detalleConsignacionIdsRaw = formData.getAll("detalleConsignacionId").map((v) => v.toString());

  const costos = parseCostos(formData);

  const productosStockNegativo: { productoId: number; nombre: string; stockActual: number; faltante: number }[] = [];

  const resultado = await prisma.$transaction(async (tx) => {
    const detallesActuales = await tx.detalleVenta.findMany({
      where: { ventaId: id },
      include: { ventaConsignacion: true },
    });
    const actualesPorId = new Map(detallesActuales.map((d) => [d.id, d]));
    const idsEnviados = new Set(detalleIdsRaw.filter(Boolean).map(Number));

    // Quitar ítems removidos en el formulario: revierte stock y vínculo de consignación
    for (const actual of detallesActuales) {
      if (idsEnviados.has(actual.id)) continue;
      if (actual.ventaConsignacion) {
        if (actual.ventaConsignacion.liquidacionId) {
          throw new Error("No se puede quitar: esta venta ya fue liquidada con el socio.");
        }
        await tx.detalleConsignacion.update({
          where: { id: actual.ventaConsignacion.detalleConsignacionId },
          data: { cantidadVendida: { decrement: actual.ventaConsignacion.cantidad } },
        });
        await tx.ventaConsignacion.delete({ where: { id: actual.ventaConsignacion.id } });
      }
      await tx.producto.update({
        where: { id: actual.productoId },
        data: { stockActual: { increment: actual.cantidad } },
      });
      await tx.detalleVenta.delete({ where: { id: actual.id } });
    }

    const detallesFinales: { cantidad: number; precioVentaUnitario: number; descuentoPorcentaje: number }[] = [];

    for (let i = 0; i < cantidades.length; i++) {
      const cantidad = cantidades[i];
      const precio = precios[i];
      const descuento = descuentos[i] || 0;
      if (!cantidad || cantidad <= 0 || !precio || precio < 0) continue;

      const detalleIdRaw = detalleIdsRaw[i];
      if (detalleIdRaw) {
        // Ítem ya existente: actualizar cantidad/precio/descuento
        const actual = actualesPorId.get(Number(detalleIdRaw));
        if (!actual) continue;

        const deltaCantidad = cantidad - actual.cantidad;

        if (actual.ventaConsignacion) {
          if (actual.ventaConsignacion.liquidacionId && (deltaCantidad !== 0 || precio !== Number(actual.precioVentaUnitario))) {
            throw new Error("No se puede modificar: esta venta ya fue liquidada con el socio.");
          }
          if (deltaCantidad !== 0) {
            const detalleConsig = await tx.detalleConsignacion.findUniqueOrThrow({
              where: { id: actual.ventaConsignacion.detalleConsignacionId },
            });
            const disponible = detalleConsig.cantidad - detalleConsig.cantidadVendida;
            if (deltaCantidad > disponible) {
              throw new Error(`Solo hay ${disponible} unidades disponibles en esa consignación.`);
            }
            await tx.detalleConsignacion.update({
              where: { id: detalleConsig.id },
              data: { cantidadVendida: { increment: deltaCantidad } },
            });
          }
          if (!actual.ventaConsignacion.liquidacionId) {
            await tx.ventaConsignacion.update({
              where: { id: actual.ventaConsignacion.id },
              data: { cantidad, precioVentaReal: precio },
            });
          }
        }

        if (deltaCantidad !== 0) {
          const productoAntes = await tx.producto.findUniqueOrThrow({ where: { id: actual.productoId } });
          const productoActualizado = await tx.producto.update({
            where: { id: actual.productoId },
            data: { stockActual: { decrement: deltaCantidad } },
          });
          if (productoActualizado.stockActual < 0 && productoAntes.stockActual >= 0) {
            const faltante = Math.min(deltaCantidad, Math.abs(productoActualizado.stockActual));
            productosStockNegativo.push({
              productoId: productoActualizado.id,
              nombre: productoActualizado.nombre,
              stockActual: productoActualizado.stockActual,
              faltante,
            });
          }
        }

        await tx.detalleVenta.update({
          where: { id: actual.id },
          data: { cantidad, precioVentaUnitario: precio, descuentoPorcentaje: descuento },
        });

        detallesFinales.push({ cantidad, precioVentaUnitario: precio, descuentoPorcentaje: descuento });
      } else {
        // Ítem nuevo agregado en esta edición
        const productoId = Number(productoIdsRaw[i]);
        if (!productoId) continue;

        const producto = await tx.producto.findUniqueOrThrow({ where: { id: productoId } });

        const detalleConsignacionId = detalleConsignacionIdsRaw[i] ? Number(detalleConsignacionIdsRaw[i]) : null;
        if (detalleConsignacionId) {
          const detalleConsig = await tx.detalleConsignacion.findUniqueOrThrow({ where: { id: detalleConsignacionId } });
          const disponible = detalleConsig.cantidad - detalleConsig.cantidadVendida;
          if (cantidad > disponible) {
            throw new Error(`Solo hay ${disponible} unidades disponibles de "${producto.nombre}" en esa consignación.`);
          }
        }

        const nuevoDetalle = await tx.detalleVenta.create({
          data: { ventaId: id, productoId, cantidad, precioVentaUnitario: precio, descuentoPorcentaje: descuento, precioCostoUnitario: producto.precioCostoUnitario },
        });

        const productoActualizado = await tx.producto.update({
          where: { id: productoId },
          data: { stockActual: { decrement: cantidad } },
        });
        if (productoActualizado.stockActual < 0 && producto.stockActual >= 0) {
          const faltante = Math.min(cantidad, Math.abs(productoActualizado.stockActual));
          productosStockNegativo.push({
            productoId: productoActualizado.id,
            nombre: productoActualizado.nombre,
            stockActual: productoActualizado.stockActual,
            faltante,
          });
        }

        if (detalleConsignacionId) {
          await tx.ventaConsignacion.create({
            data: {
              detalleConsignacionId,
              cantidad,
              precioVentaReal: precio,
              facturado,
              numeroFactura,
              detalleVentaId: nuevoDetalle.id,
            },
          });
          await tx.detalleConsignacion.update({
            where: { id: detalleConsignacionId },
            data: { cantidadVendida: { increment: cantidad } },
          });
        }

        detallesFinales.push({ cantidad, precioVentaUnitario: precio, descuentoPorcentaje: descuento });
      }
    }

    if (detallesFinales.length === 0) throw new Error("La venta debe tener al menos un producto.");

    // Costos de cobranza: se reemplazan por completo con lo enviado, lo que permite
    // editarlos de forma retroactiva en ventas ya cargadas. Los generados automáticamente
    // desde un pago (pagoVentaId) no se tocan acá: se mantienen en sync con su pago.
    await tx.costoVenta.deleteMany({ where: { ventaId: id, pagoVentaId: null } });
    const subtotalProductos = detallesFinales.reduce(
      (acc, d) => acc + d.cantidad * d.precioVentaUnitario * (1 - d.descuentoPorcentaje / 100),
      0
    );
    for (const costo of costos) {
      const montoCalculado = calcularMontoCosto(costo, subtotalProductos, costoEnvio);
      await tx.costoVenta.create({
        data: {
          ventaId: id,
          concepto: costo.concepto,
          esPorcentaje: costo.esPorcentaje,
          valor: costo.valor,
          incluyeEnvio: costo.incluyeEnvio,
          montoCalculado,
        },
      });
    }

    // Cambio de cliente: se valida que exista y se arrastra a las tarjetas del tablero de esta venta.
    const { clienteId: clienteIdAnterior } = await tx.venta.findUniqueOrThrow({ where: { id }, select: { clienteId: true } });
    let detalleCambioCliente: string | undefined;
    if (clienteIdNuevo && clienteIdNuevo !== clienteIdAnterior) {
      const [anterior, nuevo] = await Promise.all([
        tx.cliente.findUniqueOrThrow({ where: { id: clienteIdAnterior }, select: { nombre: true, apellido: true } }),
        tx.cliente.findUnique({ where: { id: clienteIdNuevo }, select: { nombre: true, apellido: true } }),
      ]);
      if (!nuevo) throw new Error("El cliente seleccionado no existe.");
      await tx.tarjetaTablero.updateMany({
        where: { ventaId: id, clienteId: clienteIdAnterior },
        data: { clienteId: clienteIdNuevo },
      });
      detalleCambioCliente = `Cliente cambiado: ${anterior.nombre} ${anterior.apellido} → ${nuevo.nombre} ${nuevo.apellido}`;
    }

    await tx.venta.update({
      where: { id },
      data: {
        canalVenta, medioPago, costoEnvio, facturado, esVentaInterna, descripcion, numeroFactura, fechaVenta,
        ...(detalleCambioCliente && clienteIdNuevo ? { clienteId: clienteIdNuevo } : {}),
      },
    });

    await registrarLog(tx, {
      usuarioId: Number(session.user.id),
      accion: "ACTUALIZAR",
      entidad: "VENTA",
      entidadId: id,
      ...(detalleCambioCliente ? { detalle: detalleCambioCliente } : {}),
    });

    const { huboPendienteHym, sinMapeoHym, conMapeoHym } = await registrarPendientesCompra(tx, productosStockNegativo);

    if (huboPendienteHym) {
      const venta = await tx.venta.findUniqueOrThrow({ where: { id }, include: { cliente: true } });
      await moverOCrearTarjetaCompraMayorista(tx, {
        ventaId: id,
        clienteId: venta.clienteId,
        titulo: `Venta a ${venta.cliente.nombre} ${venta.cliente.apellido}`,
      });
    }

    return { huboPendienteHym, sinMapeoHym, conMapeoHym };
  });

  const avisoStockManual = resultado.huboPendienteHym
    ? `\n\n⚠️ ${resultado.conMapeoHym.join(", ")} se quedó sin stock — ya arrancó la compra automática a HYM, te aviso cuando esté confirmada.`
    : "";
  if (resultado.huboPendienteHym) {
    await sendTelegramMessage(`🧾 Venta #${id} editada${avisoStockManual}`);
    ejecutarCorteCompraHym().catch((error) =>
      console.error("actualizarVenta: error disparando corte de compras HYM inmediato", error)
    );
  }
  if (resultado.sinMapeoHym.length > 0) {
    await sendTelegramMessage(
      `⚠️ ${resultado.sinMapeoHym.join(", ")} se quedó sin stock y no tiene proveedor mayorista cargado — hay que reponerlo a mano.`
    );
  }

  revalidatePath("/ventas");
  revalidatePath("/inventario");
  revalidatePath("/");
  revalidatePath("/tablero-control");
  redirect("/ventas");
}

export async function eliminarVenta(formData: FormData) {
  const session = await requireAdmin();

  const id = parseVentaId(formData.get("id"));
  if (id === null) throw new Error("Venta inválida.");

  await eliminarVentaCore(id, Number(session.user.id));

  revalidatePath("/ventas");
  revalidatePath("/inventario");
  revalidatePath("/");
}

export async function agregarPagoVenta(formData: FormData) {
  const session = await requireAdmin();

  const ventaId = parseVentaId(formData.get("ventaId"));
  if (ventaId === null) throw new Error("Venta inválida.");

  const monto = Number(formData.get("monto"));
  const comision = Number(formData.get("comision") || 0);
  const medioPago = formData.get("medioPago")?.toString().trim();
  const fechaPagoRaw = formData.get("fechaPago")?.toString().trim();
  const fechaPago = fechaPagoRaw ? new Date(fechaPagoRaw) : new Date();
  const fechaAcreditacionRaw = formData.get("fechaAcreditacion")?.toString().trim() || null;
  const fechaAcreditacion = fechaAcreditacionRaw ? new Date(fechaAcreditacionRaw) : null;
  const descripcion = formData.get("descripcion")?.toString().trim() || null;
  const cobradoPorId = formData.get("cobradoPorId") ? Number(formData.get("cobradoPorId")) : null;

  if (!monto || monto <= 0) throw new Error("Falta el monto del pago.");
  if (!medioPago) throw new Error("Falta el medio de pago.");

  await agregarPagoVentaCore(
    ventaId,
    { monto, comision, medioPago, fechaPago, fechaAcreditacion, descripcion, cobradoPorId },
    Number(session.user.id)
  );

  revalidatePath("/ventas");
  revalidatePath(`/ventas/${ventaId}/editar`);
}

export async function eliminarPagoVenta(formData: FormData) {
  const session = await requireAdmin();

  const id = Number(formData.get("id"));
  const ventaId = parseVentaId(formData.get("ventaId"));
  if (!id) throw new Error("Pago inválido.");

  await eliminarPagoVentaCore(id, Number(session.user.id));

  revalidatePath("/ventas");
  if (ventaId !== null) revalidatePath(`/ventas/${ventaId}/editar`);
}
