import { NextRequest, NextResponse, after } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  verificarSecretoTelegram,
  esChatAutorizado,
  sendTelegramMessage,
  editTelegramMessage,
  answerCallbackQuery,
} from "@/lib/telegram";
import { moverTarjetasComprMayoristaADespacho } from "@/lib/tablero";
import { armarPreviewCorteHym, ejecutarCorteCompraHym, type ItemPreviewCorteHym } from "@/lib/corte-compras-hym";
import {
  resolverPendienteSinStock,
  resolverPendienteManual,
  confirmarCompraHym,
  confirmarComprasHymPorJob,
} from "@/lib/compras-mayoristas";
import { armarNivelRaiz, armarNivelCategoria, armarListaClientes, armarInfoProveedores } from "@/lib/categorias-telegram";
import { transcribirVozTelegram } from "@/lib/transcripcion";
import { ejecutarComandoVoz } from "@/lib/comandos-voz";
import { direccionCompleta, linkWaze } from "@/lib/direccion";

type TelegramUpdate = {
  message?: { chat: { id: number }; text?: string; voice?: { file_id: string } };
  callback_query?: {
    id: string;
    data?: string;
    message?: { chat: { id: number }; message_id: number };
  };
};

const LIMITE_RESULTADOS_BUSQUEDA = 10;

async function manejarMensaje(chatId: string, texto: string) {
  console.log("telegram/webhook: manejarMensaje inicio", { chatId, texto });
  const textoLimpio = texto.trim();
  if (!textoLimpio || textoLimpio.startsWith("/")) {
    await sendTelegramMessage(
      "Hola! Escribí parte del nombre, marca o SKU de un producto para consultar precio y stock, navegá por categorías, o escribí \"cliente <nombre>\" para ver sus datos.",
      { chatId, botones: [[{ text: "🗂 Ver categorías", callback_data: "cat_root" }]] }
    );
    return;
  }

  const matchCliente = textoLimpio.match(/^clientes?\s+(.+)/i);
  if (matchCliente) {
    await manejarBusquedaCliente(chatId, matchCliente[1].trim());
    return;
  }

  const productos = await prisma.producto.findMany({
    where: {
      activo: true,
      OR: [
        { nombre: { contains: textoLimpio, mode: "insensitive" } },
        { marca: { contains: textoLimpio, mode: "insensitive" } },
        { skuInterno: { contains: textoLimpio, mode: "insensitive" } },
      ],
    },
    take: LIMITE_RESULTADOS_BUSQUEDA,
    orderBy: [{ marca: "asc" }, { nombre: "asc" }],
    select: { nombre: true, nombreTiendanube: true, marca: true, skuInterno: true, stockActual: true, precioVenta: true },
  });

  const botonesRespuesta = [
    [{ text: "🛒 Forzar corte HYM ahora", callback_data: "corte_hym:forzar" }],
    [{ text: "🗂 Ver categorías", callback_data: "cat_root" }],
  ];

  if (productos.length === 0) {
    await sendTelegramMessage(`No encontré productos para "${textoLimpio}".`, { chatId, botones: botonesRespuesta });
    return;
  }

  const lineas = productos.map(
    (p) =>
      `<b>${p.nombreTiendanube ?? p.nombre}</b> (${p.marca}) — SKU ${p.skuInterno}\nStock: ${p.stockActual} — $${Number(p.precioVenta).toFixed(2)}`
  );
  await sendTelegramMessage(lineas.join("\n\n"), { chatId, botones: botonesRespuesta });
}

async function manejarBusquedaCliente(chatId: string, nombreBuscado: string) {
  const clientes = await prisma.cliente.findMany({
    where: {
      OR: [
        { nombre: { contains: nombreBuscado, mode: "insensitive" } },
        { apellido: { contains: nombreBuscado, mode: "insensitive" } },
      ],
    },
    take: LIMITE_RESULTADOS_BUSQUEDA,
    orderBy: [{ apellido: "asc" }, { nombre: "asc" }],
    include: { _count: { select: { ventas: true } } },
  });

  if (clientes.length === 0) {
    await sendTelegramMessage(`No encontré clientes para "${nombreBuscado}".`, { chatId });
    return;
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "";
  const lineas = clientes.map(
    (c) =>
      `<b>${c.nombre} ${c.apellido}</b>\n📞 ${c.telefono}\n✉️ ${c.email ?? "-"}\n📍 <a href="${linkWaze(c)}">${direccionCompleta(c)}</a>\n🛒 Ventas: <a href="${appUrl}/clientes/${c.id}">${c._count.ventas}</a>`
  );
  await sendTelegramMessage(lineas.join("\n\n"), { chatId });
}

async function manejarMensajeVoz(chatId: string, fileId: string) {
  const texto = await transcribirVozTelegram(fileId);
  if (!texto) {
    await sendTelegramMessage("🎙 No pude transcribir el audio, probá de nuevo.", { chatId });
    return;
  }

  const resultado = await ejecutarComandoVoz(texto);
  if (!resultado) {
    await sendTelegramMessage(
      `🎙 Entendí: "${texto}", pero no reconozco ese comando. Probá "buscar alimento para perros/gatos marca X", "buscar cliente [nombre]" o "crear venta para [cliente]".`,
      { chatId }
    );
    return;
  }

  await sendTelegramMessage(resultado.texto, { chatId });
}

function textoPreviewCorteHym(conMapeo: ItemPreviewCorteHym[], sinMapeo: ItemPreviewCorteHym[]): string {
  if (conMapeo.length === 0 && sinMapeo.length === 0) {
    return "No había pendientes de HYM.";
  }

  const partes: string[] = [];

  if (conMapeo.length > 0) {
    const lineas = conMapeo.map((i) => `• ${i.nombre} (SKU ${i.skuInterno}) x${i.cantidad}`);
    partes.push(`<b>Se pedirían a HYM:</b>\n${lineas.join("\n")}`);
  } else {
    partes.push("No hay items con mapeo HYM pendientes.");
  }

  if (sinMapeo.length > 0) {
    const lineas = sinMapeo.map((i) => `• ${i.nombre} (SKU ${i.skuInterno}) x${i.cantidad}`);
    partes.push(`<b>⚠️ Sin mapeo HYM (gestionar en otro lado):</b>\n${lineas.join("\n")}`);
  }

  return partes.join("\n\n");
}

function botonesPreviewCorteHym(conMapeo: ItemPreviewCorteHym[], excluidos: number[] = []) {
  const botones = conMapeo.flatMap((i) => [
    [
      {
        text: `❌ Sacar (de este pedido): ${i.nombre}`,
        callback_data: `corte_hym_sacar:${[...excluidos, i.lineaId].join(",")}`,
      },
    ],
    [
      {
        text: `✅ Ya lo compré por fuera: ${i.nombre}`,
        callback_data: `corte_hym_resuelto:${i.lineaId}:${excluidos.join(",")}`,
      },
    ],
  ]);
  if (conMapeo.length > 0) {
    botones.push([
      { text: "✅ Confirmar pedido", callback_data: `corte_hym_confirmar_pedir:${excluidos.join(",")}` },
    ]);
  }
  return botones;
}

async function manejarCallback(
  chatId: string,
  callbackData: string,
  messageId: number | undefined
): Promise<string> {
  const [accion, ...params] = callbackData.split(":");

  if (accion === "mover_tarjetas_hym") {
    const jobId = params.join(":");
    if (!jobId) return "Callback inválido.";
    const confirmadas = await confirmarComprasHymPorJob(jobId);
    const cantidad = await moverTarjetasComprMayoristaADespacho(jobId);
    const avisoTarjetas =
      cantidad > 0
        ? `Se movieron ${cantidad} tarjeta(s) a "Lista para despacho".`
        : "No encontré tarjetas de esta compra en \"Comprar en Mayorista\".";
    return `✅ ${confirmadas} compra(s) confirmada(s). ${avisoTarjetas}`;
  }

  if (accion === "corte_hym_enviar") {
    const lineaId = Number(params[0]);
    if (!lineaId) return "Callback inválido.";
    const resultado = await ejecutarCorteCompraHym([], [lineaId]);
    if (!resultado.ok) return `🚨 Error enviando a HYM: ${resultado.error}`;
    return resultado.items === 0 ? "No se pudo enviar (sin mapeo HYM o ya procesado)." : "📦 Enviado a HYM.";
  }

  if (accion === "corte_hym_comprado") {
    const lineaId = Number(params[0]);
    if (!lineaId) return "Callback inválido.";
    const resultado = await confirmarCompraHym(lineaId);
    return resultado.ok ? "✅ Compra registrada." : `🚨 ${resultado.error}`;
  }

  if (accion === "corte_hym_otro_proveedor") {
    const lineaId = Number(params[0]);
    if (!lineaId) return "Callback inválido.";
    await resolverPendienteManual(lineaId);
    return "🔁 Marcado como comprado en otro proveedor.";
  }

  if (accion === "corte_hym" && params[0] === "forzar") {
    const { conMapeo, sinMapeo } = await armarPreviewCorteHym();
    if (conMapeo.length === 0 && sinMapeo.length === 0) return "No había pendientes de HYM.";
    await sendTelegramMessage(textoPreviewCorteHym(conMapeo, sinMapeo), {
      chatId,
      botones: botonesPreviewCorteHym(conMapeo),
    });
    return "Vista previa enviada.";
  }

  if (accion === "corte_hym_sacar") {
    const excluidos = params[0]?.split(",").map(Number).filter((n) => !Number.isNaN(n)) ?? [];
    if (excluidos.length === 0 || !messageId) return "Callback inválido.";
    const { conMapeo, sinMapeo } = await armarPreviewCorteHym();
    const restante = conMapeo.filter((i) => !excluidos.includes(i.lineaId));
    await editTelegramMessage(
      chatId,
      messageId,
      textoPreviewCorteHym(restante, sinMapeo),
      botonesPreviewCorteHym(restante, excluidos)
    );
    return "Sacado de la vista previa.";
  }

  if (accion === "corte_hym_resuelto") {
    const lineaId = Number(params[0]);
    const excluidos = params[1] ? params[1].split(",").map(Number).filter((n) => !Number.isNaN(n)) : [];
    if (!lineaId || !messageId) return "Callback inválido.";
    await resolverPendienteManual(lineaId);
    const { conMapeo, sinMapeo } = await armarPreviewCorteHym();
    const restante = conMapeo.filter((i) => !excluidos.includes(i.lineaId));
    await editTelegramMessage(
      chatId,
      messageId,
      textoPreviewCorteHym(restante, sinMapeo),
      botonesPreviewCorteHym(restante, excluidos)
    );
    return "✅ Marcado como comprado por fuera.";
  }

  if (accion === "corte_hym_confirmar_pedir") {
    if (!messageId) return "Callback inválido.";
    const excluidos = params[0] ? params[0].split(",").map(Number).filter((n) => !Number.isNaN(n)) : [];
    const { conMapeo, sinMapeo } = await armarPreviewCorteHym();
    const restante = conMapeo.filter((i) => !excluidos.includes(i.lineaId));
    if (restante.length === 0) return "No había pendientes de HYM.";
    await editTelegramMessage(
      chatId,
      messageId,
      `⚠️ ¿Seguro? Esto va a agregar ${restante.length} producto(s) al carrito REAL de HYM:\n\n${restante
        .map((i) => `• ${i.nombre} x${i.cantidad}`)
        .join("\n")}`,
      [
        [{ text: "✅ Sí, confirmar", callback_data: `corte_hym_confirmar:${excluidos.join(",")}` }],
        [{ text: "◀️ Cancelar, volver", callback_data: `corte_hym_cancelar:${excluidos.join(",")}` }],
      ]
    );
    return "Confirmá para continuar.";
  }

  if (accion === "corte_hym_cancelar") {
    if (!messageId) return "Callback inválido.";
    const excluidos = params[0] ? params[0].split(",").map(Number).filter((n) => !Number.isNaN(n)) : [];
    const { conMapeo, sinMapeo } = await armarPreviewCorteHym();
    const restante = conMapeo.filter((i) => !excluidos.includes(i.lineaId));
    await editTelegramMessage(
      chatId,
      messageId,
      textoPreviewCorteHym(restante, sinMapeo),
      botonesPreviewCorteHym(restante, excluidos)
    );
    return "Cancelado.";
  }

  if (accion === "corte_hym_confirmar") {
    if (!messageId) return "Callback inválido.";
    const excluidos = params[0] ? params[0].split(",").map(Number).filter((n) => !Number.isNaN(n)) : [];
    const resultado = await ejecutarCorteCompraHym(excluidos);
    if (!resultado.ok) return `🚨 Error forzando corte HYM: ${resultado.error}`;
    const texto =
      resultado.items === 0
        ? "No había pendientes de HYM."
        : `🛒 Corte HYM confirmado: ${resultado.items} línea(s).`;
    await editTelegramMessage(chatId, messageId, texto);
    return "Confirmado.";
  }

  if (accion === "cat_root") {
    const { texto, botones } = await armarNivelRaiz();
    if (messageId) {
      await editTelegramMessage(chatId, messageId, texto, botones);
    } else {
      await sendTelegramMessage(texto, { chatId, botones });
    }
    return "Categorías.";
  }

  if (accion === "cat") {
    const [idParam, paginaParam] = (params[0] ?? "").split(",");
    const categoriaId = Number(idParam);
    const pagina = paginaParam ? Number(paginaParam) : 1;
    if (!categoriaId || Number.isNaN(categoriaId)) return "Callback inválido.";
    const nivel = await armarNivelCategoria(categoriaId, Number.isNaN(pagina) ? 1 : pagina);
    if (!nivel) return "Categoría no encontrada.";
    if (messageId) {
      await editTelegramMessage(chatId, messageId, nivel.texto, nivel.botones);
    } else {
      await sendTelegramMessage(nivel.texto, { chatId, botones: nivel.botones });
    }
    return "Navegando categoría.";
  }

  if (accion === "clientes_lista") {
    const pagina = params[0] ? Number(params[0]) : 1;
    const nivel = await armarListaClientes(Number.isNaN(pagina) ? 1 : pagina);
    if (messageId) {
      await editTelegramMessage(chatId, messageId, nivel.texto, nivel.botones);
    } else {
      await sendTelegramMessage(nivel.texto, { chatId, botones: nivel.botones });
    }
    return "Clientes.";
  }

  if (accion === "prov_info") {
    const categoriaId = Number(params[0]);
    if (!categoriaId || Number.isNaN(categoriaId)) return "Callback inválido.";
    const nivel = await armarInfoProveedores(categoriaId);
    if (messageId) {
      await editTelegramMessage(chatId, messageId, nivel.texto, nivel.botones);
    } else {
      await sendTelegramMessage(nivel.texto, { chatId, botones: nivel.botones });
    }
    return "Información de proveedores.";
  }

  if (accion === "sin_stock") {
    const pendienteId = Number(params[0]);
    const hayStockReal = params[1] === "si";
    if (!pendienteId) return "Callback inválido.";
    await resolverPendienteSinStock(pendienteId, hayStockReal);
    return hayStockReal
      ? "✅ Marcado con stock real, se reintenta en el próximo corte."
      : "❌ Marcado sin stock, no se reintenta.";
  }

  return "Acción no reconocida.";
}

export async function POST(req: NextRequest) {
  try {
    const secretHeader = req.headers.get("x-telegram-bot-api-secret-token");
    if (!verificarSecretoTelegram(secretHeader)) {
      console.error("telegram/webhook: secreto invalido", {
        recibidoLen: secretHeader?.length ?? 0,
        esperadoLen: (process.env.TELEGRAM_WEBHOOK_SECRET ?? "").length,
      });
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const update = (await req.json()) as TelegramUpdate;
    console.log("telegram/webhook: update recibido", JSON.stringify(update));

    if (update.callback_query) {
      const cq = update.callback_query;
      const chatId = cq.message?.chat.id.toString();
      console.log("telegram/webhook: callback_query", { chatId, data: cq.data, autorizado: chatId ? esChatAutorizado(chatId) : false });
      if (!chatId || !esChatAutorizado(chatId) || !cq.data) {
        await answerCallbackQuery(cq.id);
        return NextResponse.json({ ok: true });
      }

      const textoRespuesta = await manejarCallback(chatId, cq.data, cq.message?.message_id);
      await answerCallbackQuery(cq.id, textoRespuesta);
      return NextResponse.json({ ok: true });
    }

    if (update.message) {
      const chatId = update.message.chat.id.toString();
      const autorizado = esChatAutorizado(chatId);
      console.log("telegram/webhook: message", {
        chatId,
        text: update.message.text,
        autorizado,
        TELEGRAM_CHAT_ID: process.env.TELEGRAM_CHAT_ID,
        TELEGRAM_CHAT_ID_2: process.env.TELEGRAM_CHAT_ID_2,
      });
      if (autorizado && update.message.voice) {
        // Transcribir + ejecutar el comando puede tardar más que el timeout de
        // webhook de Telegram (pocos segundos). Se responde 200 OK ya mismo y se
        // procesa en background con after(), que Vercel garantiza que corre hasta
        // terminar aunque ya se haya devuelto la respuesta HTTP.
        const fileId = update.message.voice.file_id;
        after(() =>
          manejarMensajeVoz(chatId, fileId)
            .then(() => console.log("telegram/webhook: manejarMensajeVoz completado"))
            .catch((error) => console.error("telegram/webhook: error en manejarMensajeVoz", error))
        );
      } else if (autorizado && update.message.text) {
        await manejarMensaje(chatId, update.message.text);
        console.log("telegram/webhook: manejarMensaje completado");
      }
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("telegram/webhook: error procesando update", error);
    return NextResponse.json({ ok: true, error: String(error) });
  }
}
