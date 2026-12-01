import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import React from "react";
import ReactPDF, { Document } from "@react-pdf/renderer";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { getEquipoDisplayName, getEquipoMarcaModelo } from "@/lib/equipoNombre";
import { makePdfImageResolver } from "@/components/pdf/PdfShared";
import { ListaPreciosPDF, type ListaPreciosGrupo, type ListaPreciosItem } from "@/components/ListaPreciosPDF";

const ORIGENES = {
  PROPIO:  { label: "Propios",  detalle: "Inventario propio de Mainstage Pro", archivo: "Propios" },
  EXTERNO: { label: "Externos", detalle: "Subrenta con proveedores",           archivo: "Externos" },
  PREMIUM: { label: "Premium",  detalle: "Marcas premium en subrenta",         archivo: "Premium" },
} as const;

type Origen = keyof typeof ORIGENES;

/** Resuelve en tandas: cada foto se descarga de Blob y pasa por sharp, y cientos
 *  en paralelo saturan la memoria de la función. */
async function mapEnTandas<T, R>(items: T[], tanda: number, fn: (it: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += tanda) {
    out.push(...await Promise.all(items.slice(i, i + tanda).map(fn)));
  }
  return out;
}

function agrupar(items: (ListaPreciosItem & { categoria: string; orden: number })[]): ListaPreciosGrupo[] {
  const grupos = new Map<string, { orden: number; grupo: ListaPreciosGrupo }>();
  for (const it of items) {
    if (!grupos.has(it.categoria)) {
      grupos.set(it.categoria, { orden: it.orden, grupo: { nombre: it.categoria, items: [] } });
    }
    grupos.get(it.categoria)!.grupo.items.push(it);
  }
  return Array.from(grupos.values())
    .sort((a, b) => a.orden - b.orden || a.grupo.nombre.localeCompare(b.grupo.nombre))
    .map(g => g.grupo);
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  const origen = (req.nextUrl.searchParams.get("origen") ?? "PROPIO").toUpperCase() as Origen;
  if (!(origen in ORIGENES)) {
    return NextResponse.json({ error: "Origen inválido" }, { status: 400 });
  }

  const [equipos, accesorios] = await Promise.all([
    prisma.equipo.findMany({
      where: { tipo: origen, activo: true, estadoMigracion: null },
      select: {
        id: true, descripcion: true, marca: true, modelo: true,
        cantidadTotal: true, precioRenta: true, noCotizable: true, imagenUrl: true,
        categoria: { select: { nombre: true, orden: true } },
      },
      orderBy: [{ categoria: { orden: "asc" } }, { descripcion: "asc" }],
    }),
    // El origen de un accesorio se deriva de si tiene proveedor; no hay premium.
    origen === "PREMIUM" ? [] : prisma.accesorio.findMany({
      where: { activo: true, proveedorId: origen === "EXTERNO" ? { not: null } : null },
      select: {
        id: true, nombre: true, marca: true, modelo: true,
        tipoConteo: true, cantidad: true, precioRenta: true, fotoUrl: true,
        categoria: { select: { nombre: true } },
      },
      orderBy: { nombre: "asc" },
    }),
  ]);

  // La lista es solo de precios: ni costo de proveedor ni margen, para nadie.
  // Y solo entra lo que tiene precio de renta; lo que no, no aparece.
  const resolveImg = makePdfImageResolver(path.join(process.cwd(), "public"));
  const equiposConPrecio = equipos.filter(e => e.precioRenta > 0);
  const accesoriosConPrecio = accesorios.filter(a => (a.precioRenta ?? 0) > 0);

  const equiposItems = await mapEnTandas(equiposConPrecio, 8, async e => ({
    id: e.id,
    nombre: getEquipoDisplayName(e),
    subtitulo: getEquipoMarcaModelo(e) ? e.descripcion : null,
    cantidad: e.cantidadTotal,
    precioRenta: e.precioRenta,
    imagen: await resolveImg(e.imagenUrl),
    noCotizable: e.noCotizable,
    categoria: e.categoria.nombre,
    orden: e.categoria.orden,
  }));

  const accesoriosItems = await mapEnTandas(accesoriosConPrecio, 8, async a => ({
    id: a.id,
    nombre: a.nombre,
    subtitulo: [a.marca, a.modelo].filter(Boolean).join(" · ") || null,
    cantidad: a.tipoConteo === "cuantificable" ? (a.cantidad ?? 0) : null,
    precioRenta: a.precioRenta ?? 0,
    imagen: await resolveImg(a.fotoUrl),
    categoria: a.categoria?.nombre ?? "Sin categoría",
    orden: a.categoria ? 0 : 1,
  }));

  const logoPath = path.join(process.cwd(), "public", "logo-white.png");
  const logoSrc = fs.existsSync(logoPath)
    ? `data:image/png;base64,${fs.readFileSync(logoPath).toString("base64")}`
    : null;

  const pdfStream = await ReactPDF.renderToStream(
    React.createElement(ListaPreciosPDF, {
      logoSrc,
      data: {
        origenLabel: ORIGENES[origen].label,
        origenDetalle: ORIGENES[origen].detalle,
        equipos: agrupar(equiposItems),
        accesorios: agrupar(accesoriosItems),
        totalEquipos: equiposItems.length,
        totalUnidades: equiposItems.reduce((t, e) => t + (e.cantidad ?? 0), 0),
        totalAccesorios: accesoriosItems.length,
        generadoEn: new Date().toISOString(),
      },
    }) as React.ReactElement<React.ComponentProps<typeof Document>>
  );

  const pdfBuffer = await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    pdfStream.on("data", (chunk: any) => chunks.push(Buffer.from(chunk)));
    pdfStream.on("error", reject);
    pdfStream.on("end", () => resolve(Buffer.concat(chunks)));
  });

  const fecha = new Date().toISOString().slice(0, 10);
  return new NextResponse(pdfBuffer as any, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="Lista-de-precios-${ORIGENES[origen].archivo}-${fecha}.pdf"`,
      "Content-Length": String(pdfBuffer.length),
    },
  });
}
