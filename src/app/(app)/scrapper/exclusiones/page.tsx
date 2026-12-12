import { prisma } from "@/lib/prisma";
import { vencerExclusionesScrapper, hoyArgentinaIso } from "@/lib/exclusiones-scrapper";
import { TablaExclusiones, type ProductoCatalogoHym } from "./tabla-exclusiones";

const PROVEEDOR_HYM = 5;

// "Precio hoy publicado" lee todo el catálogo de Tiendanube: puede tardar.
export const maxDuration = 60;
const UNA_SEMANA_MS = 7 * 24 * 60 * 60 * 1000;

// Fuera del componente: la fecha de corte se calcula en cada request (la página lee la base).
function haceUnaSemana() {
  return new Date(Date.now() - UNA_SEMANA_MS);
}

// Scrapper › Exclusiones: catálogo de HYM con una casilla por producto. A los tildados
// el sync diario de HYM no les cambia el precio en Tiendanube (sí el stock, y si HYM
// los marca "Sin Stock" se les vacían los precios como al resto).
// El acceso (solo administradores) lo controla el layout de /scrapper.
// Cada exclusión vale hasta la fecha (obligatoria) de la columna "Hasta"; desde el día
// siguiente se destilda sola.
export default async function ExclusionesPage() {
  await vencerExclusionesScrapper();
  const filas = await prisma.historialStockMayorista.findMany({
    where: { proveedorId: PROVEEDOR_HYM, OR: [{ activo: true }, { excluidoScrapper: true }] },
    select: {
      id: true,
      sku: true,
      codigoHym: true,
      nombre: true,
      tamanios: true,
      activo: true,
      excluidoScrapper: true,
      excluidoScrapperDesde: true,
      excluidoScrapperHasta: true,
      excluidoScrapperComprarEn: true,
      producto: { select: { skuInterno: true } },
    },
    orderBy: [{ nombre: "asc" }, { tamanios: "asc" }],
  });

  const productos: ProductoCatalogoHym[] = filas.map((f) => ({
    id: f.id,
    codigo: f.codigoHym ?? f.sku,
    nombre: f.nombre ?? "(sin nombre)",
    tamanio: f.tamanios,
    skuInterno: f.producto?.skuInterno ?? null,
    activo: f.activo,
    excluido: f.excluidoScrapper,
    hasta: f.excluidoScrapperHasta ? f.excluidoScrapperHasta.toISOString().slice(0, 10) : null,
    fechaExcluido: f.excluidoScrapperDesde ? f.excluidoScrapperDesde.toISOString() : null,
    comprarEn: f.excluidoScrapperComprarEn,
  }));

  // Cartel: rojo si algún producto lleva más de una semana excluido; si no, verde.
  const corte = haceUnaSemana();
  const hayExclusionesViejas = filas.some(
    (f) => f.excluidoScrapper && f.excluidoScrapperDesde !== null && f.excluidoScrapperDesde < corte,
  );
  const hayExclusiones = filas.some((f) => f.excluidoScrapper);

  return (
    <div className="space-y-4">
      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Exclusiones</h1>
          <p className="mt-1 text-sm text-gray-600">
            A los productos tildados el scrapper diario de HYM no les cambia el precio en Tiendanube. El stock se sigue
            actualizando y, si HYM los marca &quot;Sin Stock&quot;, se les vacían los precios como al resto. En &quot;Hasta&quot; se elige el último día de la exclusión (desde
            el día siguiente se destilda sola): es obligatorio, sin fecha no se guarda la exclusión.
          </p>
        </div>
        <p
          role="status"
          className={`self-end whitespace-nowrap rounded-lg px-3 py-2 text-sm font-bold sm:self-start ${
            hayExclusionesViejas ? "bg-red-600 text-white" : "bg-green-500 text-black"
          }`}
        >
          {hayExclusionesViejas
            ? "Hay exclusiones +1 semana"
            : hayExclusiones
              ? "Exclusiones de menos de 1 semana"
              : "Sin exclusiones"}
        </p>
      </div>
      <TablaExclusiones productos={productos} hoy={hoyArgentinaIso()} />
    </div>
  );
}
