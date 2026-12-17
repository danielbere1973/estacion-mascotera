import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { sendTelegramMessage } from "@/lib/telegram";
import { crearCompraCore } from "@/lib/compras";

export const HYM_PROVEEDOR_ID = 5;
export const COLUMNA_INGRESO_ORDEN = "Ingreso de Orden - Pendiente";
export const COLUMNA_COMPRAR_MAYORISTA = "Comprar en Mayorista";
export const COLUMNA_LISTA_PARA_DESPACHO = "Lista para despacho";
const USUARIO_SISTEMA_EMAIL = "sistema-hym@estacionmascotera.com.ar";

// Resuelve una línea PendienteCompraMayorista que HYM marcó "sin stock":
// si Daniel/Pablo confirman por WhatsApp que sí hay stock real, vuelve a
// PENDIENTE para que el próximo corte la reintente; si confirman que no
// hay stock, pasa a FALLIDO y no se vuelve a procesar automáticamente.
export async function resolverPendienteSinStock(pendienteId: number, hayStockReal: boolean) {
  if (hayStockReal) {
    await prisma.pendienteCompraMayorista.update({
      where: { id: pendienteId },
      data: { estado: "PENDIENTE", errorMotivo: null, jobId: null },
    });
  } else {
    await prisma.pendienteCompraMayorista.update({
      where: { id: pendienteId },
      data: { estado: "FALLIDO" },
    });
  }
}

// Marca un pendiente como RESUELTO sin pasar por HYM: se usa cuando ya se
// compró el producto por fuera (otro proveedor, en persona, etc.) y no tiene
// sentido que el próximo corte lo vuelva a pedir.
export async function resolverPendienteManual(pendienteId: number) {
  await prisma.pendienteCompraMayorista.update({
    where: { id: pendienteId },
    data: { estado: "RESUELTO", jobId: null },
  });
}

// Crea la Compra real contra HYM para un pendiente, usando el costo ya
// guardado (el scraper de precios corre 2 veces al día, así que el costo
// vigente ya está actualizado; no hace falta pedirlo de nuevo). Se usa tanto
// desde "✅ Ya comprado en HYM" (sin pasar por el scraper de compras) como al
// confirmar un job cuyo carrito ya quedó armado (con precioScrapeado cargado).
export async function confirmarCompraHym(pendienteId: number): Promise<{ ok: true } | { ok: false; error: string }> {
  const pendiente = await prisma.pendienteCompraMayorista.findUnique({
    where: { id: pendienteId },
    include: { producto: true },
  });
  if (!pendiente || pendiente.estado === "RESUELTO") {
    return { ok: false, error: "Pendiente no encontrado o ya resuelto" };
  }

  let precioCostoUnitario = pendiente.precioScrapeado ? Number(pendiente.precioScrapeado) : null;
  if (precioCostoUnitario === null) {
    const mapeo = await prisma.historialStockMayorista.findFirst({
      where: { productoId: pendiente.productoId, proveedorId: HYM_PROVEEDOR_ID, activo: true },
      select: { precioCostoScraped: true },
    });
    precioCostoUnitario = mapeo ? Number(mapeo.precioCostoScraped) : 0;
  }

  const usuarioSistema = await prisma.usuario.findFirstOrThrow({ where: { email: USUARIO_SISTEMA_EMAIL } });

  await prisma.$transaction(async (tx) => {
    const compra = await crearCompraCore(
      {
        proveedorId: HYM_PROVEEDOR_ID,
        productoId: pendiente.productoId,
        cantidad: pendiente.cantidad,
        precioCostoUnitario: precioCostoUnitario!,
        usuarioId: usuarioSistema.id,
        numeroPedido: pendiente.jobId,
      },
      tx
    );
    await tx.pendienteCompraMayorista.update({
      where: { id: pendiente.id },
      data: { estado: "RESUELTO", compraId: compra.compraId, jobId: null, errorMotivo: null },
    });
  });

  return { ok: true };
}

// Confirma (crea la Compra de) todas las líneas EN_PROCESO de un job: se usa
// cuando Daniel/Pablo confirman por Telegram que ya compraron en HYM el
// carrito que el scraper armó. Devuelve cuántas líneas se confirmaron.
export async function confirmarComprasHymPorJob(jobId: string): Promise<number> {
  const lineas = await prisma.pendienteCompraMayorista.findMany({
    where: { jobId, estado: "EN_PROCESO" },
    select: { id: true },
  });

  let confirmadas = 0;
  for (const linea of lineas) {
    const resultado = await confirmarCompraHym(linea.id);
    if (resultado.ok) confirmadas++;
  }
  return confirmadas;
}

// Mueve la tarjeta de una venta a "Comprar en Mayorista", o si la venta
// todavía no tiene tarjeta (ej. venta manual, que no crea tarjetas), crea una
// directamente en esa columna.
export async function moverOCrearTarjetaCompraMayorista(
  tx: Prisma.TransactionClient,
  params: { ventaId: number; clienteId: number; titulo: string }
) {
  const columna = await tx.columnaTablero.findFirst({ where: { nombre: COLUMNA_COMPRAR_MAYORISTA } });
  if (!columna) {
    console.error(`moverOCrearTarjetaCompraMayorista: no se encontró la columna "${COLUMNA_COMPRAR_MAYORISTA}"`);
    return;
  }

  const ultima = await tx.tarjetaTablero.findFirst({
    where: { columnaId: columna.id },
    orderBy: { orden: "desc" },
    select: { orden: true },
  });
  const orden = (ultima?.orden ?? 0) + 1;

  const tarjetaExistente = await tx.tarjetaTablero.findFirst({ where: { ventaId: params.ventaId } });

  if (tarjetaExistente) {
    await tx.tarjetaTablero.update({
      where: { id: tarjetaExistente.id },
      data: { columnaId: columna.id, orden },
    });
  } else {
    await tx.tarjetaTablero.create({
      data: {
        titulo: params.titulo,
        columnaId: columna.id,
        ventaId: params.ventaId,
        clienteId: params.clienteId,
        orden,
      },
    });
  }
}

// Crea la tarjeta de seguimiento de una venta que no disparó compra a
// mayorista (stock suficiente, o stock negativo sin proveedor mapeado):
// entra directo a la primera columna del tablero para que quede visible
// igual que cualquier otro pedido.
export async function crearTarjetaIngresoOrden(
  tx: Prisma.TransactionClient,
  params: { ventaId: number; clienteId: number; titulo: string }
) {
  const columna = await tx.columnaTablero.findFirst({ where: { nombre: COLUMNA_INGRESO_ORDEN } });
  if (!columna) {
    console.error(`crearTarjetaIngresoOrden: no se encontró la columna "${COLUMNA_INGRESO_ORDEN}"`);
    return;
  }

  const ultima = await tx.tarjetaTablero.findFirst({
    where: { columnaId: columna.id },
    orderBy: { orden: "desc" },
    select: { orden: true },
  });

  await tx.tarjetaTablero.create({
    data: {
      titulo: params.titulo,
      columnaId: columna.id,
      ventaId: params.ventaId,
      clienteId: params.clienteId,
      orden: (ultima?.orden ?? 0) + 1,
    },
  });
}

// Por cada producto que quedó con stock negativo, acumula (o crea) una línea
// PENDIENTE en PendienteCompraMayorista. `huboPendienteHym` indica si se generó
// al menos un pendiente con mapeo HYM (para que el caller decida si mueve/crea
// la tarjeta del Tablero en la columna "Comprar en Mayorista"). `sinMapeoHym`
// lista los productos que quedaron negativos pero no tienen mapeo HYM activo
// (otro proveedor, o venta fuera de Tiendanube de un producto con poco stock)
// para que el caller avise que la reposición sigue siendo manual.
export async function registrarPendientesCompra(
  tx: Prisma.TransactionClient,
  productosStockNegativo: { productoId: number; nombre: string; faltante: number }[]
): Promise<{ huboPendienteHym: boolean; sinMapeoHym: string[]; conMapeoHym: string[]; productoIdsConMapeoHym: number[] }> {
  let huboPendienteHym = false;
  const sinMapeoHym: string[] = [];
  const conMapeoHym: string[] = [];
  const productoIdsConMapeoHym: number[] = [];

  for (const producto of productosStockNegativo) {
    const mapeoHym = await tx.historialStockMayorista.findFirst({
      where: { productoId: producto.productoId, proveedorId: HYM_PROVEEDOR_ID, activo: true },
      select: { id: true },
    });

    if (!mapeoHym) {
      console.error(
        `registrarPendientesCompra: "${producto.nombre}" sin mapeo HYM activo, no se genera pendiente automático`
      );
      sinMapeoHym.push(producto.nombre);
      continue;
    }

    huboPendienteHym = true;
    conMapeoHym.push(producto.nombre);
    productoIdsConMapeoHym.push(producto.productoId);

    const pendienteExistente = await tx.pendienteCompraMayorista.findFirst({
      where: { productoId: producto.productoId, proveedorId: HYM_PROVEEDOR_ID, estado: "PENDIENTE" },
    });

    if (pendienteExistente) {
      await tx.pendienteCompraMayorista.update({
        where: { id: pendienteExistente.id },
        data: { cantidad: { increment: producto.faltante } },
      });
    } else {
      await tx.pendienteCompraMayorista.create({
        data: {
          productoId: producto.productoId,
          proveedorId: HYM_PROVEEDOR_ID,
          cantidad: producto.faltante,
        },
      });
    }
  }

  return { huboPendienteHym, sinMapeoHym, conMapeoHym, productoIdsConMapeoHym };
}

// Avisa por Telegram, una línea por mensaje con 3 botones, de cada pendiente
// PENDIENTE de HYM recién generado para los productos dados. Reemplaza el
// disparo automático que había antes (armaba el carrito en HYM solo, sin que
// nadie confirme): ahora alguien decide por línea si mandarla a HYM, si ya la
// compró en HYM por fuera del sistema, o si la compró en otro proveedor.
export async function avisarPendientesHymPorTelegram(productoIds: number[]) {
  if (productoIds.length === 0) return;

  const pendientes = await prisma.pendienteCompraMayorista.findMany({
    where: { estado: "PENDIENTE", proveedorId: HYM_PROVEEDOR_ID, productoId: { in: productoIds } },
    include: { producto: { select: { nombre: true, skuInterno: true } } },
  });

  for (const p of pendientes) {
    await sendTelegramMessage(
      `📦 Falta reponer: ${p.producto.nombre} (SKU ${p.producto.skuInterno}) x${p.cantidad}`,
      {
        botones: [
          [{ text: "📦 Enviar a HYM", callback_data: `corte_hym_enviar:${p.id}` }],
          [{ text: "✅ Ya comprado en HYM", callback_data: `corte_hym_comprado:${p.id}` }],
          [{ text: "🔁 Comprado en otro proveedor", callback_data: `corte_hym_otro_proveedor:${p.id}` }],
        ],
      }
    );
  }
}
