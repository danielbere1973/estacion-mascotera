// PDF del informe "Estación Mascotera vs. el mercado: análisis de precios" (corre en el navegador).
// La sección "Alerta: productos más caros que el mercado" mantiene el formato que lee
// Scrapper (src/lib/scrapper/alerta-precios.ts): una fila por línea, con columna SKU.
import { jsPDF } from "jspdf";
import { autoTable, type CellInput, type RowInput } from "jspdf-autotable";
import { TITULO_ALERTA } from "@/lib/scrapper/alerta-precios";
import type { FilaComparada, Informe } from "./calculo";

export { TITULO_INFORME } from "./calculo";
import { TITULO_INFORME } from "./calculo";

const VERDE: [number, number, number] = [21, 128, 61];
const ROJO: [number, number, number] = [185, 28, 28];
const GRIS: [number, number, number] = [107, 114, 128];
const TEXTO: [number, number, number] = [17, 24, 39];
const GRIS_CLARO: [number, number, number] = [203, 207, 214]; // Mercado Libre sin conectar
const MARGEN = 32;

const pesos = (n: number | null) => (n === null ? "—" : `$ ${Math.round(n).toLocaleString("es-AR")}`);
const pct = (n: number | null) =>
  n === null ? "—" : `${n > 0 ? "+" : ""}${n.toLocaleString("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
const entero = (n: number) => n.toLocaleString("es-AR");
const colorPct = (n: number | null) => (n === null ? GRIS : n <= -3 ? VERDE : n >= 3 ? ROJO : GRIS);
const nombreCompleto = (r: FilaComparada) => `${r.marca} ${r.producto}`;

export const fechaLarga = (d: Date) =>
  d.toLocaleDateString("es-AR", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Argentina/Buenos_Aires" });

export function nombreArchivoInforme(fecha: Date) {
  const f = fecha.toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }); // AAAA-MM-DD
  return `Estacion-Mascotera-vs-el-mercado-${f}.pdf`;
}

export function generarPdfInforme(inf: Informe): Blob {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const ancho = doc.internal.pageSize.getWidth();
  const alto = doc.internal.pageSize.getHeight();
  const util = ancho - MARGEN * 2;
  let y = MARGEN;

  const espacio = (necesario: number) => {
    if (y + necesario > alto - MARGEN - 14) {
      doc.addPage();
      y = MARGEN;
    }
  };
  const parrafo = (texto: string, tam = 9.5, color = TEXTO, estilo: "normal" | "bold" = "normal") => {
    doc.setFont("helvetica", estilo).setFontSize(tam).setTextColor(...color);
    const lineas = doc.splitTextToSize(texto, util) as string[];
    espacio(lineas.length * tam * 1.35);
    doc.text(lineas, MARGEN, y + tam);
    y += lineas.length * tam * 1.35 + 4;
  };
  const tituloSeccion = (texto: string, descripcion?: string) => {
    y += 10;
    espacio(60);
    parrafo(texto, 13, TEXTO, "bold");
    if (descripcion) parrafo(descripcion, 8.5, GRIS);
    y += 2;
  };
  const tabla = (head: string[], body: RowInput[], opciones: Parameters<typeof autoTable>[1] = {}) => {
    autoTable(doc, {
      startY: y,
      head: [head],
      body,
      margin: { left: MARGEN, right: MARGEN, bottom: MARGEN + 10 },
      theme: "striped",
      styles: { font: "helvetica", fontSize: 8, cellPadding: 3, overflow: "ellipsize", textColor: TEXTO },
      headStyles: { fillColor: [243, 244, 246], textColor: [75, 85, 99], fontStyle: "bold" },
      alternateRowStyles: { fillColor: [249, 250, 251] },
      showHead: "everyPage",
      didParseCell: (data) => {
        if (sinMl && data.section === "head" && /Mercado Libre|vs ML/.test(String(data.cell.raw))) data.cell.styles.textColor = GRIS_CLARO;
      },
      ...opciones,
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
  };
  const r = inf.resumen;
  // Sin precios de Mercado Libre (todavía no está conectado): sus columnas quedan en gris claro.
  const sinMl = r.nMl === 0;
  const celdaMl = (texto: string, color = TEXTO): CellInput =>
    sinMl ? { content: "—", styles: { textColor: GRIS_CLARO } } : { content: texto, styles: { textColor: color } };

  // ---------- Encabezado y resumen ----------
  doc.setFont("helvetica", "bold").setFontSize(20).setTextColor(...TEXTO);
  doc.text(TITULO_INFORME, MARGEN, y + 20);
  y += 34;
  parrafo(
    `Comparé ${entero(r.n)} presentaciones de tu catálogo contra Puppis, Mercado Libre y Mis Pichos. ` +
      `Mis Pichos es el competidor más barato en ${entero(r.misPichosMasBarato)} de ellas, y contra él tu diferencia mediana es ${pct(r.medMisPichos)}. ` +
      [r.medMl !== null ? `contra Mercado Libre es ${pct(r.medMl)}` : null, r.medPuppis !== null ? `contra Puppis ${pct(r.medPuppis)}` : null]
        .filter(Boolean)
        .join(" y ")
        .replace(/^c/, "C") + (r.medMl === null && r.medPuppis === null ? "" : "."),
    10.5,
  );
  parrafo(
    `Precios relevados el ${fechaLarga(inf.fecha)}` +
      (inf.fechaAnterior ? ` (relevamiento anterior: ${fechaLarga(inf.fechaAnterior)})` : "") +
      `. Negativo = tu precio es menor que el del competidor.`,
    8.5,
    GRIS,
  );
  y += 4;

  // Tarjetas de resumen
  const tarjetas: [string, string, string][] = [
    ["Presentaciones comparadas", entero(r.n), `${entero(r.nPuppis)} Puppis · ${entero(r.nMl)} Mercado Libre · ${entero(r.nMisPichos)} Mis Pichos`],
    ["Diferencia mediana vs. Puppis", pct(r.medPuppis), `Más barato en ${entero(r.baratoPuppis)} productos`],
    ["Diferencia mediana vs. Mercado Libre", pct(r.medMl), sinMl ? "Pendiente de conexión" : `Más barato en ${entero(r.baratoMl)} productos`],
    ["Diferencia mediana vs. Mis Pichos", pct(r.medMisPichos), `Más barato en ${entero(r.baratoMisPichos)} productos`],
    ["Tu posición contra el mejor precio", entero(r.nBarato), `más baratos · ${entero(r.nLinea)} en línea (±3%) · ${entero(r.nCaro)} más caros`],
  ];
  const gap = 8;
  const anchoT = (util - gap * (tarjetas.length - 1)) / tarjetas.length;
  espacio(70);
  tarjetas.forEach(([etiqueta, valor, nota], i) => {
    const x = MARGEN + i * (anchoT + gap);
    const gris = sinMl && etiqueta.includes("Mercado Libre");
    doc.setDrawColor(229, 231, 235).setFillColor(255, 255, 255).roundedRect(x, y, anchoT, 64, 4, 4, "FD");
    doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(...(gris ? GRIS_CLARO : GRIS)).text(etiqueta, x + 8, y + 14);
    doc.setFont("helvetica", "bold").setFontSize(17).setTextColor(...(gris ? GRIS_CLARO : TEXTO)).text(valor, x + 8, y + 36);
    doc.setFont("helvetica", "normal").setFontSize(7).setTextColor(...(gris ? GRIS_CLARO : GRIS)).text(doc.splitTextToSize(nota, anchoT - 16) as string[], x + 8, y + 50);
  });
  y += 76;

  // ---------- Posición por marca ----------
  tituloSeccion(
    "Posición por marca",
    "Diferencia mediana de tu precio contra cada competidor; entre paréntesis, cuántos productos tiene la marca. Negativo = estás más barato. Sin dato = la marca no tiene productos comparables en ese competidor.",
  );
  tabla(
    ["Marca", "vs. Puppis", "vs. Mercado Libre", "vs. Mis Pichos"],
    inf.porMarca.map((m) => [
      `${m.marca} (${m.productos})`,
      { content: m.medPuppis === null ? "—" : `${pct(m.medPuppis)} (${m.nPuppis})`, styles: { textColor: colorPct(m.medPuppis), halign: "right" } },
      { content: m.medMl === null ? "—" : `${pct(m.medMl)} (${m.nMl})`, styles: { textColor: sinMl ? GRIS_CLARO : colorPct(m.medMl), halign: "right" } },
      { content: m.medMisPichos === null ? "—" : `${pct(m.medMisPichos)} (${m.nMisPichos})`, styles: { textColor: colorPct(m.medMisPichos), halign: "right" } },
    ]),
    { headStyles: { fillColor: [243, 244, 246], textColor: [75, 85, 99], fontStyle: "bold", halign: "right" }, columnStyles: { 0: { halign: "left" } } },
  );

  // ---------- Top 10 diferenciales ----------
  tituloSeccion(
    "Top 10 diferenciales",
    "Productos donde tenés el mejor precio frente a todos los competidores que los venden (al menos dos de Puppis, Mercado Libre y Mis Pichos), ordenados por la ventaja contra el más barato de ellos.",
  );
  tabla(
    ["#", "SKU", "Producto", "Present.", "Tu precio", "Puppis", "Mercado Libre", "Mis Pichos", "Ventaja", "Ahorro cliente"],
    inf.top10.map((f, i) => [
      String(i + 1),
      f.sku ?? "—",
      nombreCompleto(f),
      f.presentacion,
      pesos(f.precioEm),
      pesos(f.puppis),
      celdaMl(pesos(f.ml)),
      pesos(f.misPichos),
      { content: pct(f.difMejor), styles: { textColor: VERDE } },
      pesos(f.ahorroCliente),
    ]),
    { columnStyles: { 4: { halign: "right" }, 5: { halign: "right" }, 6: { halign: "right" }, 7: { halign: "right" }, 8: { halign: "right" }, 9: { halign: "right" } } },
  );

  // ---------- Donde más le ganás a Puppis ----------
  tituloSeccion("Donde más le ganás a Puppis", "Las mayores brechas a favor contra la cadena líder.");
  tabla(
    ["#", "SKU", "Producto", "Present.", "Tu precio", "Puppis", "Diferencia"],
    inf.topPuppis.map((f, i) => [
      String(i + 1),
      f.sku ?? "—",
      nombreCompleto(f),
      f.presentacion,
      pesos(f.precioEm),
      pesos(f.puppis),
      { content: pct(f.difPuppis), styles: { textColor: colorPct(f.difPuppis) } },
    ]),
    { columnStyles: { 4: { halign: "right" }, 5: { halign: "right" }, 6: { halign: "right" } } },
  );

  // ---------- Alerta (formato que lee Scrapper) ----------
  doc.addPage();
  y = MARGEN;
  tituloSeccion(TITULO_ALERTA, "Presentaciones en las que tu precio supera en 3% o más al competidor más barato.");
  if (inf.caros.length) {
    tabla(
      ["SKU", "Producto", "Present.", "Tu precio", "Puppis", "Mercado Libre", "Mis Pichos", "Arriba del mejor"],
      inf.caros.map((f) => [
        f.sku ?? "—",
        nombreCompleto(f),
        f.presentacion,
        pesos(f.precioEm),
        pesos(f.puppis),
        celdaMl(pesos(f.ml)),
        pesos(f.misPichos),
        { content: pct(f.difMejor), styles: { textColor: ROJO } },
      ]),
      {
        styles: { font: "helvetica", fontSize: 8, cellPadding: 3, overflow: "ellipsize", textColor: TEXTO, valign: "middle" },
        columnStyles: {
          0: { cellWidth: 46 },
          1: { cellWidth: "auto" },
          2: { cellWidth: 66 },
          3: { cellWidth: 70, halign: "right" },
          4: { cellWidth: 70, halign: "right" },
          5: { cellWidth: 76, halign: "right" },
          6: { cellWidth: 70, halign: "right" },
          7: { cellWidth: 82, halign: "right" },
        },
      },
    );
  } else {
    parrafo("No hay productos más caros que el mercado.", 9, GRIS);
  }

  // ---------- Alertas del catálogo ----------
  tituloSeccion("Alertas en tu propio catálogo", "Cosas que conviene revisar antes que los precios: precios ocultos, SKU, aumentos desde el informe anterior y links de la competencia que no se pudieron leer.");
  if (inf.alertas.length) {
    tabla(
      ["Tipo", "Producto", "Qué pasa", "Qué hacer"],
      inf.alertas.map((a) => [a.tipo, a.item, a.detalle, a.accion]),
      { styles: { font: "helvetica", fontSize: 7.5, cellPadding: 3, overflow: "linebreak", textColor: TEXTO }, columnStyles: { 0: { cellWidth: 90 }, 1: { cellWidth: 220 }, 3: { cellWidth: 170 } } },
    );
  } else {
    parrafo("Sin alertas.", 9, GRIS);
  }

  // ---------- Todos los productos ----------
  doc.addPage();
  y = MARGEN;
  tituloSeccion("Todos los productos comparados", "Ordenado de mayor ventaja a mayor desventaja contra el competidor más barato.");
  tabla(
    ["SKU", "Marca", "Producto", "Present.", "Tu precio", "Puppis", "Mercado Libre", "Mis Pichos", "vs Puppis", "vs ML", "vs Mis Pichos", "Posición"],
    inf.todos.map((f) => [
      f.sku ?? "—",
      f.marca,
      f.producto,
      f.presentacion,
      pesos(f.precioEm),
      pesos(f.puppis),
      celdaMl(pesos(f.ml)),
      pesos(f.misPichos),
      { content: pct(f.difPuppis), styles: { textColor: colorPct(f.difPuppis) } },
      celdaMl(pct(f.difMl), colorPct(f.difMl)),
      { content: pct(f.difMisPichos), styles: { textColor: colorPct(f.difMisPichos) } },
      { content: f.posicion, styles: { textColor: f.posicion === "Más barato" ? VERDE : f.posicion === "Más caro" ? ROJO : GRIS } },
    ]),
    {
      styles: { font: "helvetica", fontSize: 7.5, cellPadding: 2.5, overflow: "ellipsize", textColor: TEXTO },
      columnStyles: { 4: { halign: "right" }, 5: { halign: "right" }, 6: { halign: "right" }, 7: { halign: "right" }, 8: { halign: "right" }, 9: { halign: "right" }, 10: { halign: "right" } },
    },
  );

  // ---------- Metodología ----------
  tituloSeccion("Cómo se hizo la comparación");
  parrafo(
    "Tu catálogo: precio que ve el cliente en Tiendanube (el promocional si la presentación está en oferta) para cada producto con SKU, stock y precio publicado. " +
      "Puppis: precio vigente de su tienda online para el mismo producto y tamaño. " +
      "Mercado Libre: precio de la publicación ganadora del producto de catálogo, según la API oficial de Mercado Libre; normalmente incluye envío gratis y cuotas. " +
      "Mis Pichos: precio final que muestra la ficha de cada producto en mispichos.com para ese tamaño, sin combos, packs con regalo ni descuentos por suscripción.",
    8.5,
    GRIS,
  );
  parrafo(
    `Solo se comparan los productos cargados en Vínculos (${entero(inf.totalVinculos)}), con coincidencia exacta de marca, línea y tamaño. ` +
      "\"Mejor competidor\" es el precio más bajo entre Puppis, Mercado Libre y Mis Pichos. \"En línea\" significa dentro de ±3%. " +
      "Los competidores sin stock no cuentan. No se consideran descuentos por medio de pago ni cupones de ningún sitio. " +
      `Las ofertas cambian a diario: tomalo como una foto del ${fechaLarga(inf.fecha)}.`,
    8.5,
    GRIS,
  );

  // Pie de página en todas las hojas.
  const paginas = doc.getNumberOfPages();
  for (let p = 1; p <= paginas; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(...GRIS);
    doc.text(`${TITULO_INFORME} · ${fechaLarga(inf.fecha)} · Página ${p}`, MARGEN, alto - 16);
  }
  return doc.output("blob");
}
