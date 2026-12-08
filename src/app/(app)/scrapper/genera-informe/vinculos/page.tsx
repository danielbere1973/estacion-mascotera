import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { estadoMercadoLibre } from "@/lib/mercadolibre";
import { TablaVinculos } from "./tabla-vinculos";

// Scrapper › Genera Informe › Vínculos: el link de cada producto en Puppis, Mis Pichos y
// Mercado Libre. El acceso (solo administradores) lo controla el layout de /scrapper.
export default async function VinculosPage() {
  const [vinculos, ml] = await Promise.all([
    prisma.vinculoPrecioMercado.findMany({ orderBy: [{ marca: "asc" }, { producto: "asc" }, { id: "asc" }] }),
    estadoMercadoLibre(),
  ]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-gray-900">Vínculos del informe</h1>
        <Link href="/scrapper/genera-informe" className="text-sm text-blue-700 hover:underline">
          ← Volver a Genera Informe
        </Link>
      </div>
      <p className="text-sm text-gray-600">
        Cada fila es una presentación de tu catálogo (por SKU de Tiendanube) con su link en cada competidor. Puppis lleva{" "}
        <code>?skuId=</code>, Mis Pichos <code>?talle=</code> y Mercado Libre la publicación de catálogo (<code>/p/MLA…</code>).
        Dejá vacío el link del competidor que no lo vende.
      </p>
      <TablaVinculos
        mlConectado={ml.conectado}
        vinculos={vinculos.map((v) => ({
          id: v.id,
          skuInterno: v.skuInterno ?? "",
          segmento: v.segmento,
          marca: v.marca,
          producto: v.producto,
          presentacion: v.presentacion,
          urlPuppis: v.urlPuppis ?? "",
          urlMisPichos: v.urlMisPichos ?? "",
          urlMercadoLibre: v.urlMercadoLibre ?? "",
          activo: v.activo,
        }))}
      />
    </div>
  );
}
