"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/permissions";
import { estadoSeguimiento } from "@/lib/seguimiento";
import { sincronizarGastosViajes } from "@/lib/gastos-viajes";

// Guarda el auto y el costo por km de un conductor (Logística > Costos/KM, solo Administradores).
export async function guardarVehiculo(formData: FormData) {
  await requireAdmin("LOGISTICA");
  const usuarioId = Number(formData.get("usuarioId"));
  if (!Number.isInteger(usuarioId) || usuarioId <= 0) throw new Error("Usuario inválido.");
  const costoPorKm = Number(String(formData.get("costoPorKm") ?? "").replace(",", "."));
  if (!Number.isFinite(costoPorKm) || costoPorKm < 0) throw new Error("Costo por km inválido.");
  const auto = formData.get("auto")?.toString().trim() || null;

  // Cada viaje guarda el costo por km del momento, así un cambio (ej. suba del combustible) no recalcula
  // los viajes viejos. Los que todavía no tienen costo fijo (los de antes de guardarlo en cada viaje, o los
  // hechos sin costo cargado) quedan con el valor anterior si había uno; si no, con el nuevo.
  const anterior = await prisma.vehiculoUsuario.findUnique({ where: { usuarioId }, select: { costoPorKm: true } });
  const costoPendientes = anterior && Number(anterior.costoPorKm) > 0 ? Number(anterior.costoPorKm) : costoPorKm;

  await prisma.$transaction([
    // Con costo 0 (sin cargar) siguen pendientes.
    ...(costoPendientes > 0
      ? [
          prisma.seguimientoUbicacion.updateMany({
            where: { usuarioId, costoPorKm: null },
            data: { costoPorKm: costoPendientes },
          }),
        ]
      : []),
    prisma.vehiculoUsuario.upsert({
      where: { usuarioId },
      update: { costoPorKm, auto },
      create: { usuarioId, costoPorKm, auto },
    }),
  ]);
  // Los viajes que esperaban un costo por km para pasar a Gastos.
  await sincronizarGastosViajes();
  revalidatePath("/logistica/costos-km");
  revalidatePath("/gastos");
}

// Elimina un viaje del listado de Costos/KM (solo Administradores). Uno en curso no se borra: el cliente
// todavía está mirando el seguimiento.
export async function eliminarViaje(formData: FormData) {
  await requireAdmin("LOGISTICA");
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) throw new Error("Viaje inválido.");
  const viaje = await prisma.seguimientoUbicacion.findUnique({
    where: { id },
    select: { venceAt: true, finalizadoAt: true },
  });
  if (!viaje) throw new Error("El viaje ya no existe.");
  if (estadoSeguimiento(viaje) === "ACTIVO")
    throw new Error("El viaje está en curso: dejá de compartir la ubicación antes de eliminarlo.");
  // Su gasto de Combustible (si lo tenía) se borra con el viaje (onDelete: Cascade).
  await prisma.seguimientoUbicacion.delete({ where: { id } });
  revalidatePath("/logistica/costos-km");
  revalidatePath("/gastos");
}
