import { Prisma, CanalVenta } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { registrarLog } from "@/lib/log";

export type ItemVentaInput = {
  productoId: number;
  cantidad: number;
  precioVentaUnitario: number;
  descuentoPorcentaje?: number;
  detalleConsignacionId?: number | null;
};

export type CostoVentaInput = {
  concepto: string;
  esPorcentaje: boolean;
  valor: number;
  incluyeEnvio: boolean;
};

export type CrearVentaInput = {
  clienteId: number;
  canalVenta: CanalVenta;
  medioPago: string;
  costoEnvio?: number;
  facturado?: boolean;
  esVentaInterna?: boolean;
  descripcion?: string | null;
  numeroFactura?: string | null;
  tiendanubeOrderId?: number | null;
  esMayorista?: boolean;
  comoNosConociste?: string | null;
  fechaVenta?: Date;
  fechaAcreditacion?: Date | null;
  usuarioId: number;
  vendidoPorId?: number | null;
  cobrado?: boolean;
  cobradoPorId?: number | null;
  items: ItemVentaInput[];
  costos?: CostoVentaInput[];
};

export function calcularMontoCosto(
  costo: { esPorcentaje: boolean; valor: number; incluyeEnvio: boolean },
  subtotalProductos: number,
  costoEnvio: number
) {
  const base = subtotalProductos + (costo.incluyeEnvio ? costoEnvio : 0);
  return costo.esPorcentaje ? (base * costo.valor) / 100 : costo.valor;
}

// Los combos no tienen stock propio: se venden como un producto más pero
// representan N productos reales. Antes de tocar stock hay que "explotarlos"
// en sus componentes, prorrateando el precio cobrado según el costo de cada
// uno para que el margen por producto no quede falseado.
async function explotarCombos(tx: Prisma.TransactionClient, items: ItemVentaInput[]): Promise<ItemVentaInput[]> {
  const combosIds = items.map((i) => i.productoId);
  const combos = await tx.producto.findMany({
    where: { id: { in: combosIds }, esCombo: true },
    include: { componentesCombo: { include: { producto: { select: { id: true, precioCostoUnitario: true } } } } },
  });
  const comboPorId = new Map(combos.map((c) => [c.id, c]));
  if (comboPorId.size === 0) return items;

  const resultado: ItemVentaInput[] = [];
  for (const item of items) {
    const combo = comboPorId.get(item.productoId);
    if (!combo) {
      resultado.push(item);
      continue;
    }
    if (combo.componentesCombo.length === 0) {
      throw new Error(`El combo "${combo.nombre}" no tiene componentes configurados.`);
    }

    const precioTotalItem = item.cantidad * item.precioVentaUnitario * (1 - (item.descuentoPorcentaje ?? 0) / 100);
    const costoTotalCombo = combo.componentesCombo.reduce(
      (acc, c) => acc + c.cantidad * Number(c.producto.precioCostoUnitario),
      0
    );

    for (const componente of combo.componentesCombo) {
      const costoComponente = componente.cantidad * Number(componente.producto.precioCostoUnitario);
      const proporcion = costoTotalCombo > 0 ? costoComponente / costoTotalCombo : 1 / combo.componentesCombo.length;
      resultado.push({
        productoId: componente.productoId,
        cantidad: componente.cantidad * item.cantidad,
        precioVentaUnitario: (precioTotalItem * proporcion) / (componente.cantidad * item.cantidad),
      });
    }
  }
  return resultado;
}

async function ejecutarCrearVenta(tx: Prisma.TransactionClient, inputOriginal: CrearVentaInput) {
  const input = { ...inputOriginal, items: await explotarCombos(tx, inputOriginal.items) };
  const costoEnvio = input.costoEnvio ?? 0;
  const facturado = input.facturado ?? false;
  const numeroFactura = input.numeroFactura ?? null;
  const fechaVenta = input.fechaVenta ?? new Date();
  const costos = input.costos ?? [];

  const subtotalProductos = input.items.reduce(
    (acc, it) => acc + it.cantidad * it.precioVentaUnitario * (1 - (it.descuentoPorcentaje ?? 0) / 100),
    0
  );

  const productosCosto = await tx.producto.findMany({
    where: { id: { in: input.items.map((i) => i.productoId) } },
    select: { id: true, precioCostoUnitario: true },
  });
  const preciosCosto = new Map(productosCosto.map((p) => [p.id, p.precioCostoUnitario]));

  // Se compra a demanda: se permite vender sin stock cargado todavía y que
  // stockActual quede en negativo hasta que se registre la compra que lo cubra.
  for (const item of input.items) {
    if (item.detalleConsignacionId) {
      const detalle = await tx.detalleConsignacion.findUniqueOrThrow({
        where: { id: item.detalleConsignacionId },
        include: { producto: true },
      });
      const disponible = detalle.cantidad - detalle.cantidadVendida;
      if (item.cantidad > disponible) {
        throw new Error(
          `Solo hay ${disponible} unidades disponibles de "${detalle.producto?.nombre ?? "producto"}" en esa consignación.`
        );
      }
    }
  }

  const venta = await tx.venta.create({
    data: {
      clienteId: input.clienteId,
      canalVenta: input.canalVenta,
      medioPago: input.medioPago,
      costoEnvio,
      facturado,
      esVentaInterna: input.esVentaInterna ?? false,
      descripcion: input.descripcion ?? null,
      numeroFactura,
      fechaVenta,
      fechaAcreditacion: input.fechaAcreditacion ?? null,
      vendidoPorId: input.vendidoPorId ?? null,
      cobrado: input.cobrado ?? false,
      cobradoPorId: input.cobradoPorId ?? null,
      usuarioId: input.usuarioId,
      tiendanubeOrderId: input.tiendanubeOrderId ?? null,
      esMayorista: input.esMayorista ?? false,
      comoNosConociste: input.comoNosConociste ?? null,
      detalles: {
        create: input.items.map((item) => ({
          productoId: item.productoId,
          cantidad: item.cantidad,
          precioVentaUnitario: item.precioVentaUnitario,
          descuentoPorcentaje: item.descuentoPorcentaje ?? 0,
          precioCostoUnitario: preciosCosto.get(item.productoId),
        })),
      },
    },
    include: { cliente: true, detalles: true },
  });

  const productosStockNegativo: { productoId: number; nombre: string; stockActual: number; faltante: number }[] = [];

  for (let i = 0; i < input.items.length; i++) {
    const item = input.items[i];
    const detalleVenta = venta.detalles[i];

    const productoAntes = await tx.producto.findUniqueOrThrow({
      where: { id: item.productoId },
      select: { stockActual: true },
    });

    const productoActualizado = await tx.producto.update({
      where: { id: item.productoId },
      data: { stockActual: { decrement: item.cantidad } },
    });

    if (productoActualizado.stockActual < 0) {
      // Solo cuenta como "faltante nuevo" la parte del déficit generada por esta
      // venta; si el stock ya venía negativo, ese arrastre ya debería estar
      // cubierto por un pendiente de compra anterior (evita doble conteo).
      const faltante = Math.min(item.cantidad, Math.abs(productoActualizado.stockActual));
      if (productoAntes.stockActual >= 0) {
        productosStockNegativo.push({
          productoId: productoActualizado.id,
          nombre: productoActualizado.nombre,
          stockActual: productoActualizado.stockActual,
          faltante,
        });
      }
    }

    if (item.detalleConsignacionId) {
      await tx.ventaConsignacion.create({
        data: {
          detalleConsignacionId: item.detalleConsignacionId,
          cantidad: item.cantidad,
          precioVentaReal: item.precioVentaUnitario,
          facturado,
          numeroFactura,
          fecha: fechaVenta,
          detalleVentaId: detalleVenta.id,
        },
      });
      await tx.detalleConsignacion.update({
        where: { id: item.detalleConsignacionId },
        data: { cantidadVendida: { increment: item.cantidad } },
      });
    }
  }

  for (const costo of costos) {
    const montoCalculado = calcularMontoCosto(costo, subtotalProductos, costoEnvio);
    await tx.costoVenta.create({
      data: {
        ventaId: venta.id,
        concepto: costo.concepto,
        esPorcentaje: costo.esPorcentaje,
        valor: costo.valor,
        incluyeEnvio: costo.incluyeEnvio,
        montoCalculado,
      },
    });
  }

  await registrarLog(tx, {
    usuarioId: input.usuarioId,
    accion: "CREAR",
    entidad: "VENTA",
    entidadId: venta.id,
    detalle: `Venta a ${venta.cliente.nombre} ${venta.cliente.apellido}`,
  });

  return { ventaId: venta.id, productosStockNegativo };
}

export async function crearVentaCore(input: CrearVentaInput, tx?: Prisma.TransactionClient) {
  if (input.items.length === 0) throw new Error("Agregá al menos un producto.");

  if (tx) return ejecutarCrearVenta(tx, input);
  return prisma.$transaction((t) => ejecutarCrearVenta(t, input));
}

async function ejecutarEliminarVenta(tx: Prisma.TransactionClient, ventaId: number, usuarioId: number) {
  const venta = await tx.venta.findUniqueOrThrow({ where: { id: ventaId }, include: { cliente: true } });
  const detalles = await tx.detalleVenta.findMany({
    where: { ventaId },
    include: { ventaConsignacion: true },
  });

  for (const d of detalles) {
    if (d.ventaConsignacion) {
      if (d.ventaConsignacion.liquidacionId) {
        throw new Error("No se puede eliminar: esta venta ya fue liquidada con el socio.");
      }
      await tx.detalleConsignacion.update({
        where: { id: d.ventaConsignacion.detalleConsignacionId },
        data: { cantidadVendida: { decrement: d.ventaConsignacion.cantidad } },
      });
      await tx.ventaConsignacion.delete({ where: { id: d.ventaConsignacion.id } });
    }
    await tx.producto.update({
      where: { id: d.productoId },
      data: { stockActual: { increment: d.cantidad } },
    });
  }

  await tx.venta.delete({ where: { id: ventaId } });

  await registrarLog(tx, {
    usuarioId,
    accion: "ELIMINAR",
    entidad: "VENTA",
    entidadId: ventaId,
    detalle: `Venta a ${venta.cliente.nombre} ${venta.cliente.apellido}`,
  });

  return { clienteNombre: `${venta.cliente.nombre} ${venta.cliente.apellido}` };
}

export async function eliminarVentaCore(ventaId: number, usuarioId: number, tx?: Prisma.TransactionClient) {
  if (tx) return ejecutarEliminarVenta(tx, ventaId, usuarioId);
  return prisma.$transaction((t) => ejecutarEliminarVenta(t, ventaId, usuarioId));
}

export function calcularTotalACobrar(detalles: { cantidad: number; precioVentaUnitario: number; descuentoPorcentaje: number }[], costoEnvio: number) {
  const totalProductos = detalles.reduce(
    (acc, d) => acc + d.cantidad * d.precioVentaUnitario * (1 - d.descuentoPorcentaje / 100),
    0
  );
  return totalProductos + costoEnvio;
}

export type PagoVentaInput = {
  monto: number;
  // Opcional: si viene, se guarda en el pago y genera su costo de cobranza vinculado.
  comision?: number;
  medioPago: string;
  fechaPago?: Date;
  fechaAcreditacion?: Date | null;
  descripcion?: string | null;
  cobradoPorId?: number | null;
};

export async function agregarPagoVentaCore(
  ventaId: number,
  input: PagoVentaInput,
  usuarioId: number,
  tx?: Prisma.TransactionClient
) {
  const run = async (t: Prisma.TransactionClient) => {
    const venta = await t.venta.findUniqueOrThrow({
      where: { id: ventaId },
      include: { detalles: true, pagos: true },
    });

    const totalACobrar = calcularTotalACobrar(
      venta.detalles.map((d) => ({
        cantidad: d.cantidad,
        precioVentaUnitario: Number(d.precioVentaUnitario),
        descuentoPorcentaje: Number(d.descuentoPorcentaje),
      })),
      Number(venta.costoEnvio)
    );
    const totalPagado = venta.pagos.reduce((acc, p) => acc + Number(p.monto), 0);

    if (input.monto <= 0) throw new Error("El monto del pago debe ser mayor a cero.");
    if (totalPagado + input.monto > totalACobrar + 0.01) {
      throw new Error(
        `El pago excede el total a cobrar. Ya se registraron ${totalPagado.toFixed(2)} de ${totalACobrar.toFixed(2)}.`
      );
    }

    const pago = await t.pagoVenta.create({
      data: {
        ventaId,
        monto: input.monto,
        comision: input.comision ?? 0,
        medioPago: input.medioPago,
        fechaPago: input.fechaPago ?? new Date(),
        fechaAcreditacion: input.fechaAcreditacion ?? null,
        descripcion: input.descripcion ?? null,
        cobradoPorId: input.cobradoPorId ?? null,
      },
    });

    // La comisión del pago impacta la rentabilidad como un costo de cobranza
    // vinculado a este pago, para no depender de que se la tipee dos veces.
    if (input.comision && input.comision > 0) {
      await t.costoVenta.create({
        data: {
          ventaId,
          concepto: `Comisión ${input.medioPago}`,
          esPorcentaje: false,
          valor: input.comision,
          incluyeEnvio: false,
          montoCalculado: input.comision,
          pagoVentaId: pago.id,
        },
      });
    }

    const nuevoTotalPagado = totalPagado + input.monto;
    await t.venta.update({
      where: { id: ventaId },
      data: {
        cobrado: nuevoTotalPagado >= totalACobrar - 0.01,
        cobradoPorId: input.cobradoPorId ?? venta.cobradoPorId,
        fechaAcreditacion: input.fechaAcreditacion ?? venta.fechaAcreditacion,
      },
    });

    await registrarLog(t, {
      usuarioId,
      accion: "ACTUALIZAR",
      entidad: "VENTA",
      entidadId: ventaId,
      detalle: `Pago registrado: ${input.monto}`,
    });

    return pago;
  };

  if (tx) return run(tx);
  return prisma.$transaction(run);
}

export async function editarPagoVentaCore(
  pagoId: number,
  input: PagoVentaInput,
  usuarioId: number,
  tx?: Prisma.TransactionClient
) {
  const run = async (t: Prisma.TransactionClient) => {
    const pago = await t.pagoVenta.findUniqueOrThrow({ where: { id: pagoId } });
    const venta = await t.venta.findUniqueOrThrow({
      where: { id: pago.ventaId },
      include: { detalles: true, pagos: true },
    });

    const totalACobrar = calcularTotalACobrar(
      venta.detalles.map((d) => ({
        cantidad: d.cantidad,
        precioVentaUnitario: Number(d.precioVentaUnitario),
        descuentoPorcentaje: Number(d.descuentoPorcentaje),
      })),
      Number(venta.costoEnvio)
    );
    // Lo pagado por los otros pagos de la venta (sin contar el que se edita).
    const totalOtros = venta.pagos
      .filter((p) => p.id !== pagoId)
      .reduce((acc, p) => acc + Number(p.monto), 0);

    if (input.monto <= 0) throw new Error("El monto del pago debe ser mayor a cero.");
    if (totalOtros + input.monto > totalACobrar + 0.01) {
      throw new Error(
        `El pago excede el total a cobrar. Los otros pagos suman ${totalOtros.toFixed(2)} de ${totalACobrar.toFixed(2)}.`
      );
    }

    await t.pagoVenta.update({
      where: { id: pagoId },
      data: {
        monto: input.monto,
        medioPago: input.medioPago,
        fechaPago: input.fechaPago ?? pago.fechaPago,
        fechaAcreditacion: input.fechaAcreditacion ?? null,
        descripcion: input.descripcion ?? null,
        cobradoPorId: input.cobradoPorId ?? null,
      },
    });

    // Si el pago tiene una comisión vinculada, mantener el concepto con el medio de pago.
    if (input.medioPago !== pago.medioPago) {
      await t.costoVenta.updateMany({
        where: { pagoVentaId: pagoId },
        data: { concepto: `Comisión ${input.medioPago}` },
      });
    }

    await t.venta.update({
      where: { id: pago.ventaId },
      data: { cobrado: totalOtros + input.monto >= totalACobrar - 0.01 && totalACobrar > 0 },
    });

    await registrarLog(t, {
      usuarioId,
      accion: "ACTUALIZAR",
      entidad: "VENTA",
      entidadId: pago.ventaId,
      detalle: `Pago editado: ${pago.monto} → ${input.monto}`,
    });
  };

  if (tx) return run(tx);
  return prisma.$transaction(run);
}

export async function eliminarPagoVentaCore(pagoId: number, usuarioId: number, tx?: Prisma.TransactionClient) {
  const run = async (t: Prisma.TransactionClient) => {
    const pago = await t.pagoVenta.findUniqueOrThrow({ where: { id: pagoId } });
    await t.pagoVenta.delete({ where: { id: pagoId } });

    const venta = await t.venta.findUniqueOrThrow({
      where: { id: pago.ventaId },
      include: { detalles: true, pagos: true },
    });
    const totalACobrar = calcularTotalACobrar(
      venta.detalles.map((d) => ({
        cantidad: d.cantidad,
        precioVentaUnitario: Number(d.precioVentaUnitario),
        descuentoPorcentaje: Number(d.descuentoPorcentaje),
      })),
      Number(venta.costoEnvio)
    );
    const totalPagado = venta.pagos.reduce((acc, p) => acc + Number(p.monto), 0);

    await t.venta.update({
      where: { id: pago.ventaId },
      data: { cobrado: totalPagado >= totalACobrar - 0.01 && totalACobrar > 0 },
    });

    await registrarLog(t, {
      usuarioId,
      accion: "ACTUALIZAR",
      entidad: "VENTA",
      entidadId: pago.ventaId,
      detalle: `Pago eliminado: ${pago.monto}`,
    });
  };

  if (tx) return run(tx);
  return prisma.$transaction(run);
}
