import { prisma } from "@/lib/prisma";
import { requireAuth, requireSinRestriccion } from "@/lib/permissions";
import { direccionCompleta, segundaDireccion } from "@/lib/direccion";
import { traerConductores } from "@/lib/recorridos-logistica";
import { PestanasLogistica } from "../pestanas";
import { CalculoPanel } from "./calculo-panel";

// Logística > Cálculo distancia/$: km por calle entre dos direcciones y su costo con el auto elegido.
export default async function CalculoDistanciaPage() {
  // Igual que Costos/KM: con restricción de proveedores solo ve el seguimiento en vivo.
  await requireSinRestriccion("/logistica");
  const session = await requireAuth();

  const [conductores, clientes] = await Promise.all([
    traerConductores(),
    prisma.cliente.findMany({
      orderBy: [{ apellido: "asc" }, { nombre: "asc" }],
      select: {
        id: true,
        nombre: true,
        apellido: true,
        telefono: true,
        direccion: true,
        altura: true,
        piso: true,
        dpto: true,
        localidad: true,
        cp: true,
        direccion2: true,
        altura2: true,
        piso2: true,
        dpto2: true,
        localidad2: true,
        cp2: true,
      },
    }),
  ]);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="text-xl font-semibold text-gray-900">Logística</h1>
      <PestanasLogistica activa="calculo" />
      <CalculoPanel
        // Solo los que tienen el auto o el costo cargado en Costos/KM.
        vehiculos={conductores.filter((c) => c.auto || c.costoPorKm > 0)}
        clientes={clientes.map((c) => ({
          id: c.id,
          nombre: `${c.apellido}, ${c.nombre}`,
          telefono: c.telefono,
          direccion: direccionCompleta(c),
          direccion2: c.direccion2?.trim() ? direccionCompleta(segundaDireccion(c)) : null,
        }))}
        usuarioId={Number(session.user.id)}
      />
    </div>
  );
}
