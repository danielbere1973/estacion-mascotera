// Regla de margen por costo: alimentos balanceados llevan un margen que
// depende del costo del producto (ver margenAlimentoPorCosto), en vez del
// 30% estándar. Piedras sanitarias y productos de higiene quedan excluidos
// y mantienen el margen que tengan (40% fijo).
//
// Hasta 2026-12 el filtro exigía además contenido >= 10kg, bajo la premisa
// de que bolsa más pesada = más cara. Eso se rompe en marcas premium (Royal
// Canin, Proplan): bolsas de 7.5kg pueden costar lo mismo o más que bolsas
// de 20kg de marcas estándar, y quedaban afuera de la regla con 30% fijo,
// fuera de precio de mercado (caso detectado: AF72). Se sacó el filtro de
// peso: el costo es la única variable relevante.
//
// Patrones confirmados manualmente contra el catálogo real (ver conversación
// de 2026-10-03): todo lo que menciona piedra/arena sanitaria para gatos o
// viruta sanitaria en el nombre.
const PATRONES_NO_ALIMENTO = [
  /piedra/i,
  /gattini/i,
  /konkatt/i,
  /bentonita/i,
  /bedywood/i,
  /sanitario/i,
  /absorsol/i,
];

export const MARGEN_ESTANDAR = 30;

export function esAlimentoPorNombre(nombre: string): boolean {
  return !PATRONES_NO_ALIMENTO.some((re) => re.test(nombre));
}

export function calificaParaMargenPorPeso(params: {
  nombre: string;
  unidadMedida: string;
  contenido: number;
}): boolean {
  return params.unidadMedida === "KILOGRAMOS" && esAlimentoPorNombre(params.nombre);
}

// Tramos de margen por costo, actualizados 2026-12-11 (antes: >=60k=20%,
// 45-60k=25%, <45k=30%) tras detectar que dejaban fuera de precio a bolsas
// chicas y caras de marcas premium.
function margenAlimentoPorCosto(costo: number): number {
  if (costo >= 80000) return 22;
  if (costo >= 45000) return 26;
  return 30;
}

// Para productos nuevos (sin margen previo): si no califica, usa el margen
// estándar. Para productos existentes con margen ya asignado (p.ej. piedras
// en 40%), usar calificaParaMargenPorPeso() como guard en vez de esta
// función, para no pisar ese margen con el estándar de 30%.
export function calcularMargenPorPeso(params: {
  nombre: string;
  unidadMedida: string;
  contenido: number;
  costo: number;
}): number {
  return calificaParaMargenPorPeso(params) ? margenAlimentoPorCosto(params.costo) : MARGEN_ESTANDAR;
}
