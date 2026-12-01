import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/permissions";
import { listarSeguimientosActivos, ventasDeCliente } from "./actions";
import { LogisticaPanel } from "./logistica-panel";

export default async function LogisticaPage({
  searchParams,
}: {
  searchParams: Promise<{ clienteId?: string }>;
}) {
  const session = await requireAuth();
  const params = await searchParams;
  // Para armar el link absoluto que se manda por WhatsApp.
  const h = await headers();
  const origen = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`;

  const clienteInicial = Number(params.clienteId) || null;
  const [clientes, activos, ventasIniciales] = await Promise.all([
    prisma.cliente.findMany({
      orderBy: { nombre: "asc" },
      select: {
        id: true,
        nombre: true,
        apellido: true,
        telefono: true,
        // Dirección para mostrarla con el link a Waze al compartir la ubicación.
        direccion: true,
        altura: true,
        piso: true,
        dpto: true,
        localidad: true,
        cp: true,
      },
    }),
    listarSeguimientosActivos(),
    clienteInicial ? ventasDeCliente(clienteInicial) : [],
  ]);

  return (
    <LogisticaPanel
      clientes={clientes}
      activos={activos}
      usuarioId={Number(session.user.id)}
      clienteIdInicial={params.clienteId ?? ""}
      ventasIniciales={ventasIniciales}
      origen={origen}
    />
  );
}
