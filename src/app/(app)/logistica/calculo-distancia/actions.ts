"use server";

import { prisma } from "@/lib/prisma";
import { perfilAcceso, requireAuth } from "@/lib/permissions";
import { segundaDireccion } from "@/lib/direccion";
import { buscarLugares, calcularRuta, type Lugar, type Punto } from "@/lib/ruta";

export type Ubicacion =
  | { tipo: "actual"; latitud: number; longitud: number }
  | { tipo: "direccion"; calle: string; localidad: string }
  | { tipo: "cliente"; clienteId: number; segunda: boolean };

type ErrorCalculo = { error: string };
export type Tramo = { km: number; minutos: number };
export type Ruta = { ida: Tramo; vuelta: Tramo };
export type Calculo = Ruta & { origenes: Lugar[]; destinos: Lugar[] };

// Los errores se devuelven (no se lanzan) porque en producción Next.js oculta el mensaje de los que se lanzan.
const SIN_CAMINO = "No hay un camino en auto entre esos dos puntos.";
const SIN_SERVICIO = "El servicio de mapas no respondió. Probá de nuevo en un rato.";

async function verificarAcceso() {
  await requireAuth("LOGISTICA");
  if ((await perfilAcceso()).proveedores) throw new Error("No autorizado.");
}

function puntoValido(p: Punto) {
  return (
    Number.isFinite(p.latitud) && Math.abs(p.latitud) <= 90 && Number.isFinite(p.longitud) && Math.abs(p.longitud) <= 180
  );
}

// La vuelta se calcula aparte: por las manos de las calles no siempre mide lo mismo que la ida.
async function calcularTramos(origen: Punto, destino: Punto): Promise<Ruta | ErrorCalculo> {
  const ida = await calcularRuta(origen, destino);
  const vuelta = ida && (await calcularRuta(destino, origen));
  return ida && vuelta ? { ida, vuelta } : { error: SIN_CAMINO };
}

async function resolver(u: Ubicacion, nombre: "origen" | "destino"): Promise<Lugar[] | ErrorCalculo> {
  if (u.tipo === "actual") {
    if (!puntoValido(u)) return { error: "La ubicación actual no es válida." };
    return [{ etiqueta: "Ubicación actual", latitud: u.latitud, longitud: u.longitud }];
  }

  let calle: string;
  let localidad: string;
  if (u.tipo === "cliente") {
    const cliente = await prisma.cliente.findUnique({
      where: { id: Number(u.clienteId) || 0 },
      select: {
        direccion: true,
        altura: true,
        localidad: true,
        direccion2: true,
        altura2: true,
        localidad2: true,
      },
    });
    if (!cliente) return { error: "El cliente ya no existe." };
    const d = u.segunda ? segundaDireccion(cliente) : cliente;
    calle = [d.direccion, d.altura].filter(Boolean).join(" ").trim();
    localidad = d.localidad?.trim() ?? "";
    if (!calle || !localidad) {
      return { error: "Al cliente le falta la calle o la localidad. Completala en Clientes o usá una dirección específica." };
    }
  } else {
    calle = String(u.calle).trim().slice(0, 200);
    localidad = String(u.localidad).trim().slice(0, 200);
    if (!calle || !localidad) return { error: `Completá la calle y la localidad del ${nombre}.` };
  }

  const lugares = await buscarLugares(calle, localidad);
  if (!lugares.length) {
    return { error: `No se encontró la dirección del ${nombre}: ${calle}, ${localidad}. Revisá la calle, la altura y la localidad.` };
  }
  return lugares;
}

// Ubica el origen y el destino y calcula los km. Si una dirección coincide con varios lugares usa el primero
// y devuelve todos, para poder elegir otro en pantalla.
export async function calcularDistancia(origen: Ubicacion, destino: Ubicacion): Promise<Calculo | ErrorCalculo> {
  await verificarAcceso();
  try {
    // De a uno: Nominatim pide no hacer consultas simultáneas.
    const origenes = await resolver(origen, "origen");
    if ("error" in origenes) return origenes;
    const destinos = await resolver(destino, "destino");
    if ("error" in destinos) return destinos;
    const ruta = await calcularTramos(origenes[0], destinos[0]);
    if ("error" in ruta) return ruta;
    return { ...ruta, origenes, destinos };
  } catch (e) {
    console.error("Cálculo de distancia:", e instanceof Error ? e.message : e);
    return { error: SIN_SERVICIO };
  }
}

// Recalcula entre dos lugares ya ubicados (al elegir otra de las coincidencias).
export async function recalcularRuta(origen: Punto, destino: Punto): Promise<Ruta | ErrorCalculo> {
  await verificarAcceso();
  if (!puntoValido(origen) || !puntoValido(destino)) return { error: "Ubicación inválida." };
  try {
    return await calcularTramos(origen, destino);
  } catch (e) {
    console.error("Cálculo de distancia:", e instanceof Error ? e.message : e);
    return { error: SIN_SERVICIO };
  }
}
