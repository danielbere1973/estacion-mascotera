// Cálculos del informe "Estación Mascotera vs. el mercado" con las mismas reglas del
// relevamiento del 7/12/2026: diferencia % contra cada competidor, "mejor competidor" = el
// precio más bajo entre Puppis, Mercado Libre y Mis Pichos, "en línea" = dentro de ±3%.
// Sin dependencias de servidor: lo usan el navegador (PDF) y las acciones.

export const TITULO_INFORME = "Estación Mascotera vs. el mercado: análisis de precios";

export const SITIOS = ["puppis", "ml", "misPichos"] as const;
export type Sitio = (typeof SITIOS)[number];
export const NOMBRE_SITIO: Record<Sitio, string> = { puppis: "Puppis", ml: "Mercado Libre", misPichos: "Mis Pichos" };

export type EstadoPrecioEm = "ok" | "sin-sku" | "sku-no-encontrado" | "sin-precio" | "sin-stock";

// Lo que devuelve la lectura de cada vínculo.
export type FilaLeida = {
  vinculoId: number;
  sku: string | null;
  segmento: string;
  marca: string;
  producto: string;
  presentacion: string;
  precioEm: number | null;
  estadoEm: EstadoPrecioEm;
  puppis: number | null;
  ml: number | null;
  misPichos: number | null;
  errores: { sitio: Sitio; detalle: string }[];
};

// Lo que se guarda de cada informe para compararlo con el siguiente.
export type FilaInformeGuardada = { vinculoId: number; sku: string | null; precioEm: number | null };

export type Posicion = "Más barato" | "En línea" | "Más caro";

export type FilaComparada = FilaLeida & {
  precioEm: number;
  mejor: number;
  difPuppis: number | null;
  difMl: number | null;
  difMisPichos: number | null;
  difMejor: number;
  posicion: Posicion;
  ahorroCliente: number; // mejor competidor − tu precio (positivo = el cliente ahorra con vos)
  nCompetidores: number;
};

export type Alerta = { tipo: string; item: string; detalle: string; accion: string };

export type Resumen = {
  n: number;
  nPuppis: number;
  nMl: number;
  nMisPichos: number;
  medPuppis: number | null;
  medMl: number | null;
  medMisPichos: number | null;
  baratoPuppis: number;
  baratoMl: number;
  baratoMisPichos: number;
  misPichosMasBarato: number;
  nBarato: number;
  nLinea: number;
  nCaro: number;
};

export type PorMarca = {
  marca: string;
  productos: number;
  medPuppis: number | null;
  medMl: number | null;
  medMisPichos: number | null;
  nPuppis: number;
  nMl: number;
  nMisPichos: number;
};

export type Informe = {
  fecha: Date;
  fechaAnterior: Date | null;
  totalVinculos: number;
  resumen: Resumen;
  porMarca: PorMarca[];
  top10: FilaComparada[];
  topPuppis: FilaComparada[];
  caros: FilaComparada[];
  todos: FilaComparada[];
  alertas: Alerta[];
};

const r1 = (n: number) => Math.round(n * 10) / 10;
const dif = (em: number, otro: number | null) => (otro === null ? null : r1(((em - otro) / otro) * 100));

export function mediana(valores: number[]): number | null {
  if (!valores.length) return null;
  const v = [...valores].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return r1(v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2);
}

export const posicionDe = (difMejor: number): Posicion =>
  difMejor <= -3 ? "Más barato" : difMejor >= 3 ? "Más caro" : "En línea";

const nombre = (f: { marca: string; producto: string; presentacion: string }) => `${f.marca} ${f.producto} ${f.presentacion}`;
const pesos = (n: number) => `$ ${Math.round(n).toLocaleString("es-AR")}`;

export function compararFila(f: FilaLeida): FilaComparada | null {
  if (f.estadoEm !== "ok" || f.precioEm === null) return null;
  const precios = [f.puppis, f.ml, f.misPichos].filter((x): x is number => x !== null);
  if (!precios.length) return null;
  const mejor = Math.min(...precios);
  const difMejor = dif(f.precioEm, mejor)!;
  return {
    ...f,
    precioEm: f.precioEm,
    mejor,
    difPuppis: dif(f.precioEm, f.puppis),
    difMl: dif(f.precioEm, f.ml),
    difMisPichos: dif(f.precioEm, f.misPichos),
    difMejor,
    posicion: posicionDe(difMejor),
    ahorroCliente: mejor - f.precioEm,
    nCompetidores: precios.length,
  };
}

export function calcularInforme(
  filas: FilaLeida[],
  anterior: { fecha: Date; filas: FilaInformeGuardada[] } | null,
  fecha = new Date(),
): Informe {
  const todos = filas
    .map(compararFila)
    .filter((x): x is FilaComparada => x !== null)
    .sort((a, b) => a.difMejor - b.difMejor);

  const difs = (k: "difPuppis" | "difMl" | "difMisPichos", rs = todos) =>
    rs.map((r) => r[k]).filter((x): x is number => x !== null);
  const pp = difs("difPuppis");
  const ml = difs("difMl");
  const mp = difs("difMisPichos");

  const resumen: Resumen = {
    n: todos.length,
    nPuppis: pp.length,
    nMl: ml.length,
    nMisPichos: mp.length,
    medPuppis: mediana(pp),
    medMl: mediana(ml),
    medMisPichos: mediana(mp),
    baratoPuppis: pp.filter((x) => x < 0).length,
    baratoMl: ml.filter((x) => x < 0).length,
    baratoMisPichos: mp.filter((x) => x < 0).length,
    misPichosMasBarato: todos.filter((r) => r.misPichos !== null && r.misPichos === r.mejor).length,
    nBarato: todos.filter((r) => r.posicion === "Más barato").length,
    nLinea: todos.filter((r) => r.posicion === "En línea").length,
    nCaro: todos.filter((r) => r.posicion === "Más caro").length,
  };

  const grupos = new Map<string, FilaComparada[]>();
  for (const r of todos) grupos.set(r.marca, [...(grupos.get(r.marca) ?? []), r]);
  const porMarca: PorMarca[] = [...grupos.entries()]
    .map(([marca, rs]) => ({
      marca,
      productos: rs.length,
      medPuppis: mediana(difs("difPuppis", rs)),
      medMl: mediana(difs("difMl", rs)),
      medMisPichos: mediana(difs("difMisPichos", rs)),
      nPuppis: difs("difPuppis", rs).length,
      nMl: difs("difMl", rs).length,
      nMisPichos: difs("difMisPichos", rs).length,
    }))
    .sort((a, b) => b.productos - a.productos);

  // Mejor precio frente a todos los que lo venden (al menos dos competidores).
  const top10 = todos.filter((r) => r.nCompetidores >= 2 && r.difMejor < 0).slice(0, 10);
  const topPuppis = todos
    .filter((r) => r.difPuppis !== null)
    .sort((a, b) => a.difPuppis! - b.difPuppis!)
    .slice(0, 10);
  const caros = todos.filter((r) => r.difMejor >= 3).sort((a, b) => b.difMejor - a.difMejor);

  return {
    fecha,
    fechaAnterior: anterior?.fecha ?? null,
    totalVinculos: filas.length,
    resumen,
    porMarca,
    top10,
    topPuppis,
    caros,
    todos,
    alertas: calcularAlertas(filas, anterior),
  };
}

const fechaCorta = (d: Date) =>
  d.toLocaleDateString("es-AR", { day: "numeric", month: "numeric", timeZone: "America/Argentina/Buenos_Aires" });

// Alertas del propio catálogo: lo que conviene revisar antes que los precios.
export function calcularAlertas(filas: FilaLeida[], anterior: { fecha: Date; filas: FilaInformeGuardada[] } | null): Alerta[] {
  const alertas: Alerta[] = [];
  const previo = new Map((anterior?.filas ?? []).map((f) => [f.vinculoId, f.precioEm]));

  for (const f of filas) {
    const item = nombre(f) + (f.sku ? ` (${f.sku})` : "");
    if (f.estadoEm === "sin-sku") {
      alertas.push({ tipo: "Sin SKU", item, detalle: "El vínculo no tiene SKU de Tiendanube.", accion: "Cargar el SKU en Vínculos." });
    } else if (f.estadoEm === "sku-no-encontrado") {
      alertas.push({ tipo: "SKU no encontrado", item, detalle: "No hay ninguna variante en Tiendanube con ese SKU.", accion: "Corregir el SKU en Vínculos o en Tiendanube." });
    } else if (f.estadoEm === "sin-precio") {
      alertas.push({ tipo: "Precio oculto", item, detalle: "La variante no tiene precio publicado (\"Consultar precio\").", accion: "Publicar el precio en Tiendanube." });
    } else if (f.estadoEm === "sin-stock") {
      alertas.push({ tipo: "Sin stock", item, detalle: "La variante está sin stock en Tiendanube; quedó fuera de la comparación.", accion: "Revisar el stock." });
    }

    const antes = previo.get(f.vinculoId);
    if (f.precioEm !== null && antes != null && antes > 0 && f.precioEm !== antes) {
      const pct = r1(((f.precioEm - antes) / antes) * 100);
      if (Math.abs(pct) >= 1) {
        alertas.push({
          tipo: pct > 0 ? "Aumento reciente" : "Baja reciente",
          item,
          detalle: `Pasó de ${pesos(antes)} a ${pesos(f.precioEm)} (${pct > 0 ? "+" : ""}${pct.toLocaleString("es-AR")}%) desde el informe del ${fechaCorta(anterior!.fecha)}.`,
          accion: pct > 0 ? "Confirmar que el aumento sigue alineado con el mercado." : "Verificar que la baja fue intencional.",
        });
      }
    }

    for (const e of f.errores) {
      alertas.push({ tipo: "Link a revisar", item, detalle: `${NOMBRE_SITIO[e.sitio]}: ${e.detalle}.`, accion: "Revisar o quitar el link en Vínculos." });
    }
  }
  const orden = ["Precio oculto", "SKU no encontrado", "Sin SKU", "Sin stock", "Aumento reciente", "Baja reciente", "Link a revisar"];
  return alertas.sort((a, b) => orden.indexOf(a.tipo) - orden.indexOf(b.tipo));
}
