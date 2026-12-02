import { prisma } from "@/lib/prisma";

// Cambiar el cliente de un trato lo cambia en todo lo que nació de ese trato:
// cotizaciones, proyectos, CxC, movimientos, giras, propuestas, proyectos
// creativos, solicitud de cotización y tareas.
//
// Solo se reasigna lo que todavía apuntaba al cliente anterior. Si algo del
// trato ya estaba a nombre de otro cliente a propósito (p. ej. una CxC que paga
// un tercero), no se le pisa.
export async function cascadaCambioClienteTrato(tratoId: string, anteriorId: string, nuevoId: string) {
  if (anteriorId === nuevoId) return null;

  const cotizaciones = await prisma.cotizacion.findMany({ where: { tratoId }, select: { id: true } });
  const cotIds = cotizaciones.map((c) => c.id);

  // Un proyecto puede no tener tratoId pero sí venir de una cotización del trato.
  const proyectos = await prisma.proyecto.findMany({
    where: { OR: [{ tratoId }, ...(cotIds.length ? [{ cotizacionId: { in: cotIds } }] : [])] },
    select: { id: true },
  });
  const proyIds = proyectos.map((p) => p.id);

  const deCliente = { clienteId: anteriorId };
  const data = { clienteId: nuevoId };

  const [cot, proy, cxc, mov, giras, propuestas, creativos, solicitudes, tareas] = await prisma.$transaction([
    prisma.cotizacion.updateMany({ where: { tratoId, ...deCliente }, data }),
    prisma.proyecto.updateMany({ where: { id: { in: proyIds }, ...deCliente }, data }),
    prisma.cuentaCobrar.updateMany({
      where: {
        ...deCliente,
        OR: [{ proyectoId: { in: proyIds } }, { cotizacionId: { in: cotIds } }],
      },
      data,
    }),
    prisma.movimientoFinanciero.updateMany({ where: { proyectoId: { in: proyIds }, ...deCliente }, data }),
    prisma.gira.updateMany({ where: { tratoId, ...deCliente }, data }),
    prisma.propuestaServicio.updateMany({ where: { tratoId, ...deCliente }, data }),
    prisma.proyectoCreativo.updateMany({ where: { tratoId, ...deCliente }, data }),
    prisma.solicitudCotizacion.updateMany({ where: { tratoId, ...deCliente }, data }),
    prisma.tarea.updateMany({ where: { tratoId, ...deCliente }, data }),
  ]);

  return {
    cotizaciones: cot.count,
    proyectos: proy.count,
    cuentasCobrar: cxc.count,
    movimientos: mov.count,
    giras: giras.count,
    propuestas: propuestas.count,
    proyectosCreativos: creativos.count,
    solicitudes: solicitudes.count,
    tareas: tareas.count,
  };
}
