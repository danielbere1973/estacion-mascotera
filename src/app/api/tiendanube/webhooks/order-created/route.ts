import { NextRequest, NextResponse } from "next/server";
import { verificarFirmaTiendanube } from "@/lib/tiendanube-webhook";
import { prisma } from "@/lib/prisma";
import { crearVentaCore, agregarPagoVentaCore } from "@/lib/ventas";
import { buscarOCrearCliente } from "@/lib/clientes";
import { sendTelegramMessage } from "@/lib/telegram";
import {
  registrarPendientesCompra,
  moverOCrearTarjetaCompraMayorista,
  crearTarjetaIngresoOrden,
  avisarPendientesHymPorTelegram,
} from "@/lib/compras-mayoristas";

const USUARIO_SISTEMA_EMAIL = "sistema-tiendanube@estacionmascotera.com.ar";

type PedidoTiendanube = {
  id: number;
  number: number;
  status: string;
  customer: {
    name: string;
    email: string | null;
    phone: string | null;
    identification: string | null;
  };
  shipping_address: {
    address?: string | null;
    number?: string | null;
    floor?: string | null;
    locality?: string | null;
    city?: string | null;
    province?: string | null;
    zipcode?: string | null;
  } | null;
  shipping_cost_customer: string;
  gateway: string | null;
  payment_status: string | null;
  total_paid: string;
  paid_at: string | null;
  products: {
    sku: string | null;
    name: string;
    quantity: string;
    price: string;
  }[];
};

async function traerPedidoTiendanube(storeId: string, accessToken: string, orderId: number): Promise<PedidoTiendanube> {
  const res = await fetch(`https://api.tiendanube.com/v1/${storeId}/orders/${orderId}`, {
    headers: {
      Authentication: `bearer ${accessToken}`,
      "User-Agent": "Sistema-EM-Sync (danielbere@gmail.com)",
    },
  });

  if (!res.ok) {
    throw new Error(`Error consultando pedido ${orderId} en Tiendanube: ${res.status} ${await res.text()}`);
  }

  return (await res.json()) as PedidoTiendanube;
}

// Nosotros guardamos la dirección del cliente en un solo campo de texto;
// Tiendanube la manda partida en varios (calle, número, piso/depto, CP,
// localidad, provincia), así que la concatenamos para no perder datos.
function armarDireccion(shippingAddress: PedidoTiendanube["shipping_address"]): string | undefined {
  if (!shippingAddress) return undefined;

  const calleYNumero = [shippingAddress.address, shippingAddress.number].filter(Boolean).join(" ");

  const localidad = [shippingAddress.locality, shippingAddress.city]
    .filter((parte): parte is string => Boolean(parte && parte.trim()))
    .filter((parte, i, arr) => arr.indexOf(parte) === i) // evita repetir si locality === city
    .join(" ");

  const partes = [
    calleYNumero,
    shippingAddress.floor,
    shippingAddress.zipcode,
    localidad,
    shippingAddress.province,
  ].filter((parte): parte is string => Boolean(parte && parte.trim()));

  return partes.length > 0 ? partes.join(", ") : undefined;
}

function partirNombre(nombreCompleto: string) {
  const partes = nombreCompleto.trim().split(/\s+/);
  const nombre = partes[0] || "Cliente";
  const apellido = partes.slice(1).join(" ");
  return { nombre, apellido };
}

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const hmac = req.headers.get("x-linkedstore-hmac-sha256");

  if (!verificarFirmaTiendanube(rawBody, hmac)) {
    return NextResponse.json({ error: "Firma inválida" }, { status: 401 });
  }

  const { id, store_id } = JSON.parse(rawBody) as { id: number; store_id: number };

  const ventaExistente = await prisma.venta.findUnique({ where: { tiendanubeOrderId: id } });
  if (ventaExistente) {
    return NextResponse.json({ ok: true, duplicado: true });
  }

  const config = await prisma.tiendanubeConfig.findUnique({ where: { storeId: String(store_id) } });
  if (!config) {
    return NextResponse.json({ error: "Tienda no configurada" }, { status: 404 });
  }

  let pedido: PedidoTiendanube;
  try {
    pedido = await traerPedidoTiendanube(config.storeId, config.accessToken, id);
  } catch (error) {
    console.error("order-created: error obteniendo pedido de Tiendanube", error);
    return NextResponse.json({ error: "No se pudo obtener el pedido" }, { status: 502 });
  }

  if (pedido.status === "cancelled") {
    console.error(`order-created: pedido ${pedido.number} ya está cancelado, no se crea venta`);
    return NextResponse.json({ ok: true, error: "Pedido cancelado" });
  }

  const productos = await prisma.producto.findMany({
    where: { skuInterno: { in: pedido.products.map((p) => p.sku).filter((sku): sku is string => !!sku) } },
    select: { id: true, skuInterno: true },
  });
  const productoPorSku = new Map(productos.map((p) => [p.skuInterno, p.id]));

  const skusNoResueltos: string[] = [];
  const items = pedido.products
    .map((p) => {
      if (!p.sku || !productoPorSku.has(p.sku)) {
        if (p.sku) skusNoResueltos.push(p.sku);
        return null;
      }
      return {
        productoId: productoPorSku.get(p.sku)!,
        cantidad: Number(p.quantity),
        precioVentaUnitario: Number(p.price),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  if (items.length === 0) {
    console.error(`order-created: ningún SKU resuelto para el pedido ${pedido.number}`, skusNoResueltos);
    await sendTelegramMessage(
      `⚠️ Pedido Tiendanube #${pedido.number} sin productos con SKU vinculado. SKUs: ${skusNoResueltos.join(", ") || "(sin SKU)"}`
    );
    return NextResponse.json({ ok: true, error: "Sin productos con SKU vinculado" });
  }

  const usuarioSistema = await prisma.usuario.findFirstOrThrow({ where: { email: USUARIO_SISTEMA_EMAIL } });

  const { nombre, apellido } = partirNombre(pedido.customer.name);
  const costoEnvio = Number(pedido.shipping_cost_customer) || 0;

  let ventaId: number;
  let clienteId: number;
  let productosStockNegativo: { productoId: number; nombre: string; stockActual: number; faltante: number }[];
  let huboPendienteHym: boolean;
  let productoIdsConMapeoHym: number[];
  try {
    const resultado = await prisma.$transaction(async (tx) => {
      const cliente = await buscarOCrearCliente(tx, {
        nombre,
        apellido,
        direccion: armarDireccion(pedido.shipping_address),
        telefono: pedido.customer.phone,
        email: pedido.customer.email,
        dni: pedido.customer.identification,
      });

      const esPagoNube = pedido.gateway === "pago-nube" && pedido.payment_status === "paid";

      const venta = await crearVentaCore(
        {
          clienteId: cliente.clienteId,
          canalVenta: "TIENDANUBE",
          medioPago: esPagoNube ? "Pagos Nube" : "Tiendanube",
          costoEnvio,
          facturado: false,
          usuarioId: usuarioSistema.id,
          tiendanubeOrderId: pedido.id,
          items,
        },
        tx
      );

      // Tiendanube no expone la comisión de Pagos Nube ni la fecha real de
      // acreditación en la cuenta por API: se precarga el pago con lo que sí
      // viene (monto y fecha de pago) y esos dos campos quedan para completar a mano.
      if (esPagoNube) {
        await agregarPagoVentaCore(
          venta.ventaId,
          {
            monto: Number(pedido.total_paid),
            comision: 0,
            medioPago: "Pagos Nube",
            fechaPago: pedido.paid_at ? new Date(pedido.paid_at) : new Date(),
            fechaAcreditacion: null,
          },
          usuarioSistema.id,
          tx
        );
      }

      const { huboPendienteHym, productoIdsConMapeoHym } = await registrarPendientesCompra(
        tx,
        venta.productosStockNegativo
      );

      return {
        ventaId: venta.ventaId,
        clienteId: cliente.clienteId,
        productosStockNegativo: venta.productosStockNegativo,
        huboPendienteHym,
        productoIdsConMapeoHym,
      };
    });
    ventaId = resultado.ventaId;
    clienteId = resultado.clienteId;
    productosStockNegativo = resultado.productosStockNegativo;
    huboPendienteHym = resultado.huboPendienteHym;
    productoIdsConMapeoHym = resultado.productoIdsConMapeoHym;
  } catch (error) {
    console.error(`order-created: error creando venta para pedido ${pedido.number}`, error);
    await sendTelegramMessage(
      `🚨 Error creando venta automática para pedido Tiendanube #${pedido.number}: ${error instanceof Error ? error.message : String(error)}`
    );
    return NextResponse.json({ error: "No se pudo crear la venta" }, { status: 500 });
  }

  const tituloTarjeta = `Orden #${pedido.number} ${nombre} ${apellido}`.trim();

  try {
    if (huboPendienteHym) {
      await prisma.$transaction((tx) =>
        moverOCrearTarjetaCompraMayorista(tx, { ventaId, clienteId, titulo: tituloTarjeta })
      );
    } else {
      await prisma.$transaction((tx) =>
        crearTarjetaIngresoOrden(tx, { ventaId, clienteId, titulo: tituloTarjeta })
      );
    }
  } catch (error) {
    console.error("order-created: error creando tarjeta de tablero", error);
  }

  if (huboPendienteHym) {
    await avisarPendientesHymPorTelegram(productoIdsConMapeoHym);
  }

  const avisoSkus =
    skusNoResueltos.length > 0
      ? `\n\n⚠️ Hay productos sin vincular a un SKU interno, revisalos a mano: ${skusNoResueltos.join(", ")}`
      : "";
  const avisoStock =
    productosStockNegativo.length > 0
      ? huboPendienteHym
        ? `\n\n⚠️ ${productosStockNegativo.map((p) => p.nombre).join(", ")} se quedó sin stock — te aviso aparte qué hacer con HYM.`
        : `\n\n⚠️ ${productosStockNegativo.map((p) => p.nombre).join(", ")} se quedó sin stock y no tiene proveedor mayorista cargado — hay que reponerlo a mano.`
      : "\n\n✅ Hay stock de todo, ya podés preparar el envío.";
  await sendTelegramMessage(
    `🎉 ¡Nueva venta por Tiendanube!\nCliente: ${nombre} ${apellido}\nPedido #${pedido.number} · ${items.length} producto(s)${avisoSkus}${avisoStock}`
  );

  return NextResponse.json({ ok: true, ventaId });
}
