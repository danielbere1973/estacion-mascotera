import { distanciaMetros } from "@/lib/km-recorridos";

// Ubica direcciones en el mapa y calcula los km por calle entre dos puntos, con servicios públicos sin API key.
//
// Para ubicar una dirección se consultan tres, porque cada uno pone algunas alturas a varios km de donde están:
// - Nominatim (OpenStreetMap).
// - USIG (Gobierno de la Ciudad), que cubre CABA y Gran Buenos Aires.
// - Georef (datos.gob.ar), todo el país.
// Vale el lugar en el que coinciden al menos dos. Si no hay acuerdo se devuelven todos, para elegir en pantalla.
//
// La ruta en auto la calcula OSRM (OpenStreetMap). A estos servicios solo se les manda la dirección o las
// coordenadas, nunca el nombre ni otros datos del cliente.

export type Punto = { latitud: number; longitud: number };
export type Lugar = Punto & { etiqueta: string };

const TIMEOUT_MS = 7_000;
const MAXIMO_LUGARES = 5;
// Dos resultados más cerca que esto son el mismo lugar.
const MISMO_LUGAR_M = 300;

async function traerJson<T>(base: string, params: Record<string, string>): Promise<T> {
  const r = await fetch(`${base}?${new URLSearchParams(params)}`, {
    headers: { "User-Agent": "calculo-distancia/1.0" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!r.ok) throw new Error(`${new URL(base).host} respondió ${r.status}`);
  return r.json() as Promise<T>;
}

function normalizar(s: string) {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

type Busqueda = { calle: string; localidad: string; provincia: string; esCaba: boolean };

// "Haedo, Buenos Aires" → localidad y provincia. En CABA el barrio no hace falta: las calles no se repiten.
function separarLocalidad(texto: string): Omit<Busqueda, "calle"> {
  const corte = texto.lastIndexOf(",");
  const localidad = (corte < 0 ? texto : texto.slice(0, corte)).trim();
  const provincia = corte < 0 ? "" : texto.slice(corte + 1).trim();
  if (normalizar(provincia || localidad) === "caba") {
    return { localidad: "", provincia: "Ciudad Autónoma de Buenos Aires", esCaba: true };
  }
  return { localidad, provincia, esCaba: false };
}

type RespuestaNominatim = { display_name: string; lat: string; lon: string; address?: { house_number?: string } }[];

async function buscarEnNominatim({ calle, localidad, provincia }: Busqueda): Promise<Lugar[]> {
  const resultados = await traerJson<RespuestaNominatim>("https://nominatim.openstreetmap.org/search", {
    q: [calle, localidad, provincia].filter(Boolean).join(", "),
    format: "jsonv2",
    countrycodes: "ar",
    addressdetails: "1",
    limit: String(MAXIMO_LUGARES),
  });
  // Si no tiene la altura devuelve cualquier punto de la calle, que puede quedar a varios km: esos se descartan.
  const altura = calle.match(/(\d+)\s*$/)?.[1];
  return resultados
    .filter((r) => !altura || r.address?.house_number?.split(/\D+/).includes(altura))
    .map((r) => ({ etiqueta: r.display_name, latitud: Number(r.lat), longitud: Number(r.lon) }));
}

type RespuestaUsig = {
  direccionesNormalizadas?: {
    direccion: string;
    nombre_localidad?: string;
    nombre_partido?: string;
    coordenadas?: { x?: string | number; y?: string | number };
  }[];
};

async function buscarEnUsig({ calle, localidad, provincia, esCaba }: Busqueda): Promise<Lugar[]> {
  if (!esCaba && normalizar(provincia) !== "buenos aires") return [];
  const zona = esCaba ? "caba" : localidad;
  const { direccionesNormalizadas = [] } = await traerJson<RespuestaUsig>(
    "https://servicios.usig.buenosaires.gob.ar/normalizar/",
    { direccion: `${calle}, ${zona}`, geocodificar: "TRUE", maxOptions: "10" }
  );
  return direccionesNormalizadas.flatMap((d) => {
    const enZona = [d.nombre_localidad, d.nombre_partido].some((n) => n && normalizar(n) === normalizar(zona));
    const latitud = Number(d.coordenadas?.y);
    const longitud = Number(d.coordenadas?.x);
    // A veces normaliza la dirección pero no la ubica (sin coordenadas).
    if (!enZona || !latitud || !longitud) return [];
    const barrio = d.nombre_localidad && d.nombre_localidad !== d.nombre_partido ? ` (${d.nombre_localidad})` : "";
    return [{ etiqueta: `${d.direccion}${barrio}`, latitud, longitud }];
  });
}

type RespuestaGeoref = {
  direcciones: { nomenclatura: string; ubicacion: { lat: number | null; lon: number | null } }[];
};

async function buscarEnGeoref({ calle, localidad, provincia }: Busqueda): Promise<Lugar[]> {
  const pedir = async (zona: Record<string, string>) => {
    const { direcciones } = await traerJson<RespuestaGeoref>("https://apis.datos.gob.ar/georef/api/direcciones", {
      direccion: calle,
      ...(provincia ? { provincia } : {}),
      ...zona,
      max: "10",
    });
    return direcciones.flatMap(({ nomenclatura, ubicacion }) =>
      ubicacion.lat == null || ubicacion.lon == null
        ? []
        : [{ etiqueta: nomenclatura, latitud: ubicacion.lat, longitud: ubicacion.lon }]
    );
  };
  if (!localidad) return pedir({});
  const lugares = await pedir({ localidad });
  // Hay localidades que Georef conoce como partido (ej. Vicente López).
  return lugares.length ? lugares : pedir({ departamento: localidad });
}

// Lugares que coinciden con "calle y altura" en una localidad ("Localidad, Provincia"), el más probable primero.
export async function buscarLugares(calle: string, localidadCompleta: string): Promise<Lugar[]> {
  const busqueda = { calle, ...separarLocalidad(localidadCompleta) };
  // En orden de confianza: el primero es el que se usa si no hay acuerdo.
  const respuestas = await Promise.allSettled([
    buscarEnNominatim(busqueda),
    buscarEnUsig(busqueda),
    buscarEnGeoref(busqueda),
  ]);

  const distintos: { lugar: Lugar; servicios: Set<number> }[] = [];
  respuestas.forEach((r, servicio) => {
    if (r.status === "rejected") return;
    for (const lugar of r.value) {
      const mismo = distintos.find(
        (d) =>
          distanciaMetros(d.lugar.latitud, d.lugar.longitud, lugar.latitud, lugar.longitud) < MISMO_LUGAR_M
      );
      if (mismo) mismo.servicios.add(servicio);
      else distintos.push({ lugar, servicios: new Set([servicio]) });
    }
  });

  if (!distintos.length) {
    // Si alguno no respondió no se puede decir que la dirección no existe.
    const fallo = respuestas.find((r) => r.status === "rejected");
    if (fallo) throw fallo.reason;
  }
  const confirmados = distintos.filter((d) => d.servicios.size > 1);
  return (confirmados.length ? confirmados : distintos).slice(0, MAXIMO_LUGARES).map((d) => d.lugar);
}

type RespuestaOsrm = { code: string; routes?: { distance: number; duration: number }[] };

// Km y minutos (sin tránsito) de la ruta en auto, o null si no hay camino entre los dos puntos.
export async function calcularRuta(origen: Punto, destino: Punto): Promise<{ km: number; minutos: number } | null> {
  const puntos = [origen, destino].map((p) => `${p.longitud},${p.latitud}`).join(";");
  const pedir = (servidor: string) =>
    traerJson<RespuestaOsrm>(`${servidor}/route/v1/driving/${puntos}`, { overview: "false" });
  const r = await pedir("https://router.project-osrm.org").catch(() =>
    pedir("https://routing.openstreetmap.de/routed-car")
  );
  const ruta = r.code === "Ok" ? r.routes?.[0] : undefined;
  return ruta ? { km: ruta.distance / 1000, minutos: Math.round(ruta.duration / 60) } : null;
}
