import { AlertaPreciosCliente } from "./alerta-precios-cliente";

// "Impactar cambios en TN" actualiza las variantes de a una: con muchas puede tardar.
export const maxDuration = 300;

export default function AnalisisInformesPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold text-gray-900">Analisis Informes</h1>
      <AlertaPreciosCliente />
    </div>
  );
}
