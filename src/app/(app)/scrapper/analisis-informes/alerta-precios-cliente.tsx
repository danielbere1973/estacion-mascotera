"use client";

import dynamic from "next/dynamic";

// El informe se recupera del navegador (localStorage), así que se arma solo en el cliente.
export const AlertaPreciosCliente = dynamic(() => import("./alerta-precios").then((m) => m.AlertaPrecios), {
  ssr: false,
  loading: () => <p className="text-sm text-gray-400">Cargando…</p>,
});
