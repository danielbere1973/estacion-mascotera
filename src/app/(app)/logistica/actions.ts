"use server";

import { randomBytes } from "crypto";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/permissions";
import { DURACION_SEGUIMIENTO_MS } from "@/lib/seguimiento";
import { sumarKm } from "@/lib/km-recorridos";
import { sincronizarGastosViajes } from "@/lib/gastos-viajes";

type Posicion = { latitud: number; longitud: number; precision: number | null };

function posicionValida(p: Posicion) {
  return (
    Number.isFinite(p.latitud) &&
    Number.isFinite(p.longitud) &&
    Math.abs(p.latitud) <= 90 &&
    Math.abs(p.longitud) <= 180
  );
}

// Arranca un seguimiento nuevo para el cliente. Si el mismo usuario tenía otro
// activo se finaliza: un celular manda una sola ubicación a la vez.
export async function iniciarSeguimiento(clienteId: number, posicion: Posicion, ventaId?: number | null) {
  const session = await requireAuth("LOGISTICA");
  const usuarioId = Number(session.user.id);
  if (!posicionValida(posicion)) throw new Error("Ubicación inválida.");

  // La venta tiene que ser de ese cliente.
  const venta =
    ventaId != null
      ? await prisma.venta.findFirst({ where: { id: ventaId, clienteId }, select: { id: true } })
      : null;
  if (ventaId != null && !venta) throw new Error("La venta elegida no es de ese cliente.");

  const cliente = await prisma.cliente.findUnique({
    where: { id: clienteId },
    select: { nombre: true, telefono: true },
  });
  if (!cliente) throw new Error("Cliente no encontrado.");

  // El costo por km del auto queda fijo en el viaje (si cambia después, no recalcula los viajes viejos).
  const vehiculo = await prisma.vehiculoUsuario.findUnique({ where: { usuarioId }, select: { costoPorKm: true } });
  const costoPorKm = vehiculo && Number(vehiculo.costoPorKm) > 0 ? vehiculo.costoPorKm : null;

  const ahora = new Date();
  const [, seguimiento] = await prisma.$transaction([
    prisma.seguimientoUbicacion.updateMany({
      where: { usuarioId, finalizadoAt: null, venceAt: { gt: ahora } },
      data: { finalizadoAt: ahora },
    }),
    prisma.seguimientoUbicacion.create({
      data: {
        token: randomBytes(16).toString("base64url"),
        clienteId,
        usuarioId,
        ventaId: venta?.id ?? null,
        costoPorKm,
        latitud: posicion.latitud,
        longitud: posicion.longitud,
        precision: posicion.precision,
        ubicacionAt: ahora,
        venceAt: new Date(ahora.getTime() + DURACION_SEGUIMIENTO_MS),
        // Punto de partida para contar los km (si la lectura es precisa).
        ...(sumarKm({ kmLatitud: null, kmLongitud: null, kmAt: null, kmRecorridos: 0 }, posicion, ahora) ?? {}),
      },
      select: { id: true, token: true, venceAt: true },
    }),
  ]);

  // El viaje anterior que se cerró recién (o alguno vencido) pasa a Gastos como Combustible.
  await sincronizarGastosViajes();
  revalidatePath("/logistica");
  revalidatePath("/gastos");
  return { ...seguimiento, clienteNombre: cliente.nombre, clienteTelefono: cliente.telefono };
}

// Guarda la posición y suma los km recorridos. activo = false si el seguimiento ya no está
// activo (venció o lo finalizaron desde otro lado), para que el celular deje de mandar posiciones.
export async function actualizarUbicacion(
  token: string,
  posicion: Posicion
): Promise<{ activo: boolean; km: number | null }> {
  const session = await requireAuth("LOGISTICA");
  const ahora = new Date();
  const seguimiento = await prisma.seguimientoUbicacion.findFirst({
    where: { token, usuarioId: Number(session.user.id), finalizadoAt: null, venceAt: { gt: ahora } },
    select: { id: true, kmLatitud: true, kmLongitud: true, kmAt: true, kmRecorridos: true },
  });
  if (!seguimiento) return { activo: false, km: null };
  if (!posicionValida(posicion)) return { activo: true, km: seguimiento.kmRecorridos };

  const km = sumarKm(seguimiento, posicion, ahora);
  await prisma.seguimientoUbicacion.update({
    where: { id: seguimiento.id },
    data: {
      latitud: posicion.latitud,
      longitud: posicion.longitud,
      precision: posicion.precision,
      ubicacionAt: ahora,
      ...(km ?? {}),
    },
  });
  return { activo: true, km: km?.kmRecorridos ?? seguimiento.kmRecorridos };
}

// Seguimientos activos de todo el equipo, para la lista y el mapa general de
// Logística (solo usuarios logueados; el cliente nunca ve esto).
export async function listarSeguimientosActivos() {
  await requireAuth("LOGISTICA");
  return prisma.seguimientoUbicacion.findMany({
    where: { finalizadoAt: null, venceAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      token: true,
      usuarioId: true,
      latitud: true,
      longitud: true,
      precision: true,
      ubicacionAt: true,
      venceAt: true,
      kmRecorridos: true,
      cliente: {
        select: {
          nombre: true,
          apellido: true,
          telefono: true,
          direccion: true,
          altura: true,
          piso: true,
          dpto: true,
          localidad: true,
          cp: true,
        },
      },
      usuario: { select: { nombre: true, apellido: true } },
    },
  });
}

export async function finalizarSeguimiento(id: number) {
  await requireAuth("LOGISTICA");
  await prisma.seguimientoUbicacion.updateMany({
    where: { id, finalizadoAt: null },
    data: { finalizadoAt: new Date() },
  });
  await sincronizarGastosViajes();
  revalidatePath("/logistica");
  revalidatePath("/gastos");
}

export type VentaParaEntrega = { id: number; fecha: string; total: number };

// Últimas ventas del cliente, para elegir cuál se entrega al compartir la ubicación.
export async function ventasDeCliente(clienteId: number): Promise<VentaParaEntrega[]> {
  await requireAuth("LOGISTICA");
  return traerVentasDeCliente(clienteId);
}

async function traerVentasDeCliente(clienteId: number): Promise<VentaParaEntrega[]> {
  const ventas = await prisma.venta.findMany({
    where: { clienteId, esVentaInterna: false },
    orderBy: { fechaVenta: "desc" },
    take: 10,
    select: {
      id: true,
      fechaVenta: true,
      costoEnvio: true,
      detalles: { select: { cantidad: true, precioVentaUnitario: true, descuentoPorcentaje: true } },
    },
  });
  return ventas.map((v) => ({
    id: v.id,
    fecha: v.fechaVenta.toISOString(),
    total:
      v.detalles.reduce(
        (acc, d) => acc + d.cantidad * Number(d.precioVentaUnitario) * (1 - Number(d.descuentoPorcentaje) / 100),
        0
      ) + Number(v.costoEnvio),
  }));
}
