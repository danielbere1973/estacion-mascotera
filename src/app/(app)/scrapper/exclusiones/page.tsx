import { prisma } from "@/lib/prisma";
import { TablaExclusiones, type ProductoCatalogoHym } from "./tabla-exclusiones";

const PROVEEDOR_HYM = 5;

// Scrapper › Exclusiones: catálogo de HYM con una casilla por producto. A los tildados
// el sync diario de HYM no les cambia el precio en Tiendanube (sí el stock, y si HYM
// los marca "Sin Stock" se les vacían los precios como al resto).
// El acceso (solo administradores) lo controla el layout de /scrapper.
export default async function ExclusionesPage() {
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
  }));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-gray-900">Exclusiones</h1>
        <p className="mt-1 text-sm text-gray-600">
          A los productos tildados el scrapper diario de HYM no les cambia el precio en Tiendanube. El stock se sigue
          actualizando y, si HYM los marca &quot;Sin Stock&quot;, se les vacían los precios como al resto.
        </p>
      </div>
      <TablaExclusiones productos={productos} />
    </div>
  );
}
