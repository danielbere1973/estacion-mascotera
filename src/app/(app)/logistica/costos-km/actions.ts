"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/permissions";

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
  revalidatePath("/logistica/costos-km");
}
