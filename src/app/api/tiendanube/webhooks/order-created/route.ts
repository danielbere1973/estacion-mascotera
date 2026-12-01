import { NextRequest, NextResponse } from "next/server";
import { verificarFirmaTiendanube } from "@/lib/tiendanube-webhook";
import { prisma } from "@/lib/prisma";
import { crearVentaCore, agregarPagoVentaCore, obtenerOCrearProductoSinVincular, type ItemVentaInput } from "@/lib/ventas";
import { buscarOCrearCliente } from "@/lib/clientes";
import { sendTelegramMessage } from "@/lib/telegram";
import {
  registrarPendientesCompra,
  moverOCrearTarjetaCompraMayorista,
  crearTarjetaIngresoOrden,
} from "@/lib/compras-mayoristas";
import { ejecutarCorteCompraHym } from "@/lib/corte-compras-hym";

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

  // Un producto sin SKU vinculado no debe hacer perder la venta: el cliente ya
  // pagó. Se carga igual con un producto placeholder y se guarda el nombre/SKU
  // real pedido para que alguien lo reemplace por el producto definitivo.
  const itemsSinResolver: { sku: string | null; name: string; quantity: string; price: string }[] = [];
  const items = pedido.products
    .map((p) => {
      if (p.sku && productoPorSku.has(p.sku)) {
        return {
          productoId: productoPorSku.get(p.sku)!,
          cantidad: Number(p.quantity),
          precioVentaUnitario: Number(p.price),
        };
      }
      itemsSinResolver.push(p);
      return null;
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const usuarioSistema = await prisma.usuario.findFirstOrThrow({ where: { email: USUARIO_SISTEMA_EMAIL } });

  const { nombre, apellido } = partirNombre(pedido.customer.name);
  const costoEnvio = Number(pedido.shipping_cost_customer) || 0;

  let ventaId: number;
  let clienteId: number;
  let productosStockNegativo: { productoId: number; nombre: string; stockActual: number; faltante: number }[];
  let huboPendienteHym: boolean;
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

      let productoSinVincularId: number | null = null;
      const itemsFinales: ItemVentaInput[] = [...items];
      if (itemsSinResolver.length > 0) {
        const productoSinVincular = await obtenerOCrearProductoSinVincular(tx);
        productoSinVincularId = productoSinVincular.id;
        for (const p of itemsSinResolver) {
          itemsFinales.push({
            productoId: productoSinVincular.id,
            cantidad: Number(p.quantity),
            precioVentaUnitario: Number(p.price),
            nombreOriginalTiendanube: `${p.name}${p.sku ? ` (SKU: ${p.sku})` : ""}`,
          });
        }
      }

      const venta = await crearVentaCore(
        {
          clienteId: cliente.clienteId,
          canalVenta: "TIENDANUBE",
          medioPago: esPagoNube ? "Pagos Nube" : "Tiendanube",
          costoEnvio,
          facturado: false,
          usuarioId: usuarioSistema.id,
          tiendanubeOrderId: pedido.id,
          items: itemsFinales,
        },
        tx
      );

      // El producto placeholder no tiene stock real: su "faltante" no es un
      // problema de reposición, así que no debe generar pendiente de compra
      // ni aparecer en el aviso de stock (ya se avisa aparte, como SKU sin vincular).
      const productosStockNegativoReal = venta.productosStockNegativo.filter(
        (p) => p.productoId !== productoSinVincularId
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

      const { huboPendienteHym } = await registrarPendientesCompra(tx, productosStockNegativoReal);

      return {
        ventaId: venta.ventaId,
        clienteId: cliente.clienteId,
        productosStockNegativo: productosStockNegativoReal,
        huboPendienteHym,
      };
    });
    ventaId = resultado.ventaId;
    clienteId = resultado.clienteId;
    productosStockNegativo = resultado.productosStockNegativo;
    huboPendienteHym = resultado.huboPendienteHym;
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
    ejecutarCorteCompraHym().catch((error) =>
      console.error("order-created: error disparando corte de compras HYM inmediato", error)
    );
  }

  const avisoSkus =
    itemsSinResolver.length > 0
      ? `\n\n🚨 ${itemsSinResolver.length} producto(s) sin SKU vinculado, cargados con placeholder "Artículo sin vincular": ${itemsSinResolver
          .map((p) => `${p.name}${p.sku ? ` (SKU ${p.sku})` : ""}`)
          .join(", ")}. Hay que crear el producto y reemplazarlo en la venta. Contacto: ${nombre} ${apellido}${
          pedido.customer.phone ? ` · ${pedido.customer.phone}` : ""
        }`
      : "";
  const avisoStock =
    productosStockNegativo.length > 0
      ? huboPendienteHym
        ? `\n\n⚠️ ${productosStockNegativo.map((p) => p.nombre).join(", ")} se quedó sin stock — ya arrancó la compra automática a HYM, te aviso cuando esté confirmada.`
        : `\n\n⚠️ ${productosStockNegativo.map((p) => p.nombre).join(", ")} se quedó sin stock y no tiene proveedor mayorista cargado — hay que reponerlo a mano.`
      : "\n\n✅ Hay stock de todo, ya podés preparar el envío.";
  await sendTelegramMessage(
    `🎉 ¡Nueva venta por Tiendanube!\nCliente: ${nombre} ${apellido}\nPedido #${pedido.number} · ${pedido.products.length} producto(s)${avisoSkus}${avisoStock}`
  );

  return NextResponse.json({ ok: true, ventaId });
}
