import { AlertaPrecios } from "./alerta-precios";

// "Impactar cambios en TN" actualiza las variantes de a una: con muchas puede tardar.
export const maxDuration = 300;

export default function ScrapperPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold text-gray-900">Scrapper</h1>
      <AlertaPrecios />
    </div>
  );
}
