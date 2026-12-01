import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { notaVisibleDeCotizacion } from "@/lib/rider-cotizacion";
import { sincronizarProveedoresDeEquipos } from "@/lib/proveedor-equipos";
import { etiquetaNivel } from "@/lib/servicios-direccion";

// Migración lazy: hasta hoy un trato tenía a lo más un proyecto (índice único en
// proyectos.tratoId). Ahora un trato puede generar varios proyectos (uno por
// cotización aprobada), así que soltamos ese índice único en la primera corrida.
// Idempotente y seguro de correr múltiples veces.
let _indiceTratoSoltado = false;
export async function ensureTratoIndiceSoltado() {
  if (_indiceTratoSoltado) return;
  try {
    await prisma.$executeRawUnsafe(`DROP INDEX IF EXISTS "proyectos_tratoId_key"`);
  } catch { /* ya soltado o no existe */ }
  _indiceTratoSoltado = true;
}

function proximoLunesTraEvento(fecha: Date): Date {
  const d = new Date(fecha);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 1);
  const dow = d.getDay();
  d.setDate(d.getDate() + (8 - dow) % 7);
  return d;
}

// Checklist operativo base para producción técnica / dirección técnica
const CHECKLIST_BASE = [
  "Confirmar personal asignado",
  "Confirmar equipos propios",
  "Confirmar equipos externos / proveedores",
  "Confirmar transporte",
  "Confirmar alimentación / catering",
  "Confirmar hospedaje (si aplica)",
  "Confirmar horarios del evento y montaje",
  "Confirmar documentos técnicos (rider, input list, plot)",
  "Confirmar contactos clave del cliente y del lugar",
  "Solicitar a administración presupuesto operativo (gasolinas, emergencia y gastos necesarios)",
  "Solicitar y coordinar catering de producción de acuerdo al número de personal",
  "Cierre financiero preliminar confirmado",
];

// Checklist operativo base para renta de equipo
const CHECKLIST_RENTA = [
  "Confirmar lista de equipos a entregar",
  "Verificar inventario y estado del equipo antes de salida",
  "Preparar y revisar hoja de entrega (firmas y cantidades)",
  "Confirmar dirección y horario de entrega",
  "Confirmar fecha y horario de devolución/recolección",
  "Confirmar si el cliente tiene técnico propio (y su contacto)",
  "Confirmar anticipo y condiciones de pago",
  "Confirmar contacto del cliente para el día de entrega",
  "Empacar y etiquetar equipo por bulto",
  "Registrar fotos del equipo al momento de entrega",
  "Obtener firma de responsiva al entregar",
  "Verificar regreso del equipo en buen estado",
  "Cierre financiero confirmado",
];

/**
 * Genera el siguiente número de proyecto (PRY-YYYY-NNN) leyendo el máximo actual.
 * Dentro de una transacción, ve los proyectos creados por llamadas previas.
 */
async function siguienteNumeroProyecto(tx: Prisma.TransactionClient): Promise<string> {
  const year = new Date().getFullYear();
  const last = await tx.proyecto.findFirst({
    where: { numeroProyecto: { startsWith: `PRY-${year}-` } },
    orderBy: { numeroProyecto: "desc" },
    select: { numeroProyecto: true },
  });
  const nextNum = last ? parseInt(last.numeroProyecto.split("-")[2]) + 1 : 1;
  return `PRY-${year}-${String(nextNum).padStart(3, "0")}`;
}

/**
 * Crea un proyecto completo a partir de una cotización dentro de una transacción:
 * proyecto, equipos, CxP de externos, checklist, CxC y bitácora.
 *
 * NO modifica el estado de la cotización ni la etapa del trato — eso lo maneja
 * el endpoint que la invoca, para poder reutilizarla en aprobación individual y
 * en cierre de venta multi-cotización.
 *
 * Es idempotente por cotización: si ya existe un proyecto para esa cotización,
 * lo devuelve sin crear otro.
 */
export async function crearProyectoDesdeCotizacion(
  tx: Prisma.TransactionClient,
  cotizacionId: string,
  usuario: { id: string; name?: string | null },
): Promise<{ id: string; numeroProyecto: string; yaExistia: boolean }> {
  const cot = await tx.cotizacion.findUnique({
    where: { id: cotizacionId },
    include: {
      trato: true, cliente: true, lineas: true,
      proyecto: { select: { id: true, numeroProyecto: true } },
      venue: { select: { direccion: true, linkMaps: true } },
    },
  });

  if (!cot) throw new Error(`Cotización ${cotizacionId} no encontrada`);
  if (cot.proyecto) {
    return { id: cot.proyecto.id, numeroProyecto: cot.proyecto.numeroProyecto, yaExistia: true };
  }

  const numeroProyecto = await siguienteNumeroProyecto(tx);

  // Coordinador de producción por defecto: Rodrigo Vera (fallback: quien creó la cotización)
  const esRentaProy = (cot.tipoServicio || cot.trato?.tipoServicio) === "RENTA";
  let coordinadorId = cot.creadaPorId;
  if (!esRentaProy) {
    const rodrigo = await tx.user.findFirst({
      where: { name: { contains: "Rodrigo Vera", mode: "insensitive" }, active: true },
      select: { id: true },
    });
    if (rodrigo) coordinadorId = rodrigo.id;
  }

  const hoy = new Date();
  const fechaEvento = cot.fechaEvento ?? new Date(hoy.getTime() + 30 * 24 * 60 * 60 * 1000);

  // El alcance palomeado en el descubrimiento son claves de `ServicioPM`; al brief
  // del proyecto baja el nombre del servicio, no la clave.
  const nombresServicio = new Map<string, string>();
  {
    let claves: string[] = [];
    try { claves = cot.trato?.serviciosInteres ? JSON.parse(cot.trato.serviciosInteres) : []; } catch { /* ignore */ }
    if (Array.isArray(claves) && claves.length > 0) {
      const pm = await tx.servicioPM.findMany({
        where: { clave: { in: claves.filter((c) => typeof c === "string") } },
        select: { clave: true, nombre: true },
      });
      for (const s of pm) nombresServicio.set(s.clave, s.nombre);
    }
  }

  const lineasEquipo = cot.lineas.filter(
    (l) => ["EQUIPO_PROPIO", "EQUIPO_EXTERNO"].includes(l.tipo) && l.equipoId,
  );

  // Paquetes: expandir sus componentes (en notasInternas) a equipos propios del proyecto.
  // El paquete se cotiza como un concepto, pero su inventario se hereda pieza por pieza.
  const equiposDePaquetes: { equipoId: string; cantidad: number; dias: number }[] = [];
  for (const l of cot.lineas.filter((x) => x.tipo === "PAQUETE")) {
    let comps: { equipoId?: string; cantidad?: number }[] = [];
    try { comps = JSON.parse(l.notasInternas ?? "{}").componentes ?? []; } catch { /* ignore */ }
    for (const c of comps) {
      if (!c.equipoId) continue;
      equiposDePaquetes.push({
        equipoId: c.equipoId,
        cantidad: Math.round((c.cantidad ?? 0) * l.cantidad),
        dias: l.dias,
      });
    }
  }

  // 1. Crear el proyecto
  const proy = await tx.proyecto.create({
    data: {
      numeroProyecto,
      tratoId: cot.tratoId ?? undefined,
      cotizacionId: cot.id,
      clienteId: cot.clienteId,
      encargadoId: coordinadorId,
      nombre: cot.nombreEvento || `Proyecto ${cot.numeroCotizacion}`,
      estado: "PLANEACION",
      zona: cot.zonaEvento ?? "LOCAL",
      tipoEvento: cot.tipoEvento || cot.trato?.tipoEvento || "OTRO",
      tipoServicio: cot.tipoServicio || cot.trato?.tipoServicio,
      recoleccionStatus: (cot.tipoServicio || cot.trato?.tipoServicio) === "RENTA" ? "PENDIENTE" : "NO_APLICA",
      fechaEvento,
      // Servicio de varios días: heredar las fechas explícitas del descubrimiento (día 1 = fechaEvento).
      fechasEvento: cot.trato?.fechasEvento ?? null,
      lugarEvento: cot.lugarEvento,
      // El venue del catálogo baja con su dirección y su link de Google Maps.
      venueId: cot.venueId ?? null,
      direccionVenue: cot.venue?.direccion ?? null,
      linkMaps: cot.venue?.linkMaps ?? null,
      descripcionGeneral: cot.observaciones,
      horaInicioEvento: cot.horaInicioEvento ?? cot.trato?.horaInicioEvento ?? null,
      horaFinEvento: cot.horaFinEvento ?? cot.trato?.horaFinEvento ?? null,
      horaInicioMontaje: cot.trato?.ventanaMontajeInicio ?? null,
      duracionMontajeHrs: cot.trato?.duracionMontajeHrs ?? null,
      encargadoLugar: cot.trato?.contactoVenueNombre ?? null,
      encargadoLugarContacto: cot.trato?.contactoVenueTelefono ?? null,
      detallesEspecificos: (() => {
        const partes: string[] = [];
        if (cot.trato?.notas) partes.push(cot.trato.notas);
        const tipoSrv = cot.tipoServicio || cot.trato?.tipoServicio;
        if (tipoSrv !== "RENTA") {
          try {
            // Solo los que existen en el catálogo: los tratos viejos traen códigos
            // de otra época que no significan nada para quien lee el brief.
            const claves: string[] = cot.trato?.serviciosInteres ? JSON.parse(cot.trato.serviciosInteres) : [];
            const nombres = claves.map((c) => nombresServicio.get(c)).filter(Boolean);
            if (nombres.length > 0) partes.push(`Servicios contratados: ${nombres.join(", ")}`);
          } catch { /* ignore */ }
          if (cot.trato?.nivelInvolucramiento) {
            partes.push(`Nivel de involucramiento: ${etiquetaNivel(cot.trato.nivelInvolucramiento)}`);
          }
          if (cot.trato?.ideasReferencias) partes.push(`Referencias: ${cot.trato.ideasReferencias}`);
          if (cot.trato?.ventanaMontajeFin) partes.push(`Límite montaje: ${cot.trato.ventanaMontajeFin}`);
          if (cot.trato?.horaTerminoMontaje) partes.push(`Salida desmontaje: ${cot.trato.horaTerminoMontaje}`);
          try {
            const s = cot.trato?.scoutingData ? JSON.parse(cot.trato.scoutingData) : {};
            const venue: string[] = [];
            if (s.nombreVenue) venue.push(`Venue: ${s.nombreVenue}`);
            if (s.direccion) venue.push(`Dir: ${s.direccion}`);
            if (s.largo && s.ancho) venue.push(`Dimensiones: ${s.largo}m × ${s.ancho}m${s.alturaMaxima ? ` × ${s.alturaMaxima}m alt` : ""}`);
            if (s.voltajeDisponible || s.amperajeTotalDisponible) venue.push(`Eléctrico: ${[s.fases, s.voltajeDisponible && `${s.voltajeDisponible}V`, s.amperajeTotalDisponible && `${s.amperajeTotalDisponible}A`].filter(Boolean).join(", ")}`);
            if (s.restriccionDecibeles) venue.push(`Límite dB: ${s.restriccionDecibeles}`);
            if (s.restriccionHorarioAcceso) venue.push(`Horario acceso: ${s.restriccionHorarioAcceso}`);
            if (s.restriccionInstalacion) venue.push(`Restricciones: ${s.restriccionInstalacion}`);
            if (s.accesoVehicular) venue.push(`Acceso vehicular: ${s.accesoVehicular}`);
            if (s.notasScouting) venue.push(`Notas venue: ${s.notasScouting}`);
            if (venue.length > 0) partes.push(venue.join(" | "));
          } catch { /* ignore */ }
        }
        return partes.length > 0 ? partes.join("\n") : null;
      })(),
      logisticaRenta: (() => {
        if ((cot.tipoServicio || cot.trato?.tipoServicio) !== "RENTA") return null;
        try {
          const s = cot.trato?.scoutingData ? JSON.parse(cot.trato.scoutingData) : {};
          if (!s.rentaPiso && !s.rentaHorarioEntrega && !s.rentaHorarioRecoleccion) return null;
          return JSON.stringify({
            piso: s.rentaPiso || null,
            hayElevador: s.rentaHayElevador || null,
            horarioEntrega: s.rentaHorarioEntrega || null,
            horarioRecoleccion: s.rentaHorarioRecoleccion || null,
            zonaCarga: s.rentaZonaCarga || null,
            accesoVehicular: s.rentaAccesoVehicular || null,
            notas: s.rentaNotasEntrega || null,
          });
        } catch { return null; }
      })(),
    },
  });

  // 2. Copiar equipos al proyecto (incluyendo proveedorId para externos).
  // Una misma pieza de equipo puede aparecer en varias líneas de la cotización
  // (ej. "2× para monitoreo" + "4× para backstage"): se agrupan por
  // equipo+tipo+proveedor en una sola fila de proyecto_equipos con la cantidad
  // sumada, para no duplicar la fila en el rider (bug reportado en Lazy Sunday).
  type EquipoAgrupado = {
    proyectoId: string; cotizacionId: string; equipoId: string; tipo: string; cantidad: number; dias: number;
    costoExterno: number | null; proveedorId: string | null; notas: string | null;
  };
  const equiposAgrupados = new Map<string, EquipoAgrupado>();
  const acumular = (item: {
    equipoId: string; tipo: string; cantidad: number; dias: number;
    costoExterno: number | null; proveedorId: string | null; notas: string | null;
  }) => {
    const key = `${item.equipoId}::${item.tipo}::${item.proveedorId ?? ""}`;
    const previo = equiposAgrupados.get(key);
    if (!previo) {
      equiposAgrupados.set(key, {
        proyectoId: proy.id, cotizacionId: cot.id, equipoId: item.equipoId, tipo: item.tipo,
        cantidad: item.cantidad, dias: item.dias,
        costoExterno: item.costoExterno, proveedorId: item.proveedorId, notas: item.notas,
      });
      return;
    }
    // Costo externo ponderado por cantidad (por si el precio unitario difiere entre líneas).
    if (previo.costoExterno != null || item.costoExterno != null) {
      const totalPrevio = (previo.costoExterno ?? 0) * previo.cantidad;
      const totalNuevo = (item.costoExterno ?? 0) * item.cantidad;
      const cantidadTotal = previo.cantidad + item.cantidad;
      previo.costoExterno = cantidadTotal > 0 ? (totalPrevio + totalNuevo) / cantidadTotal : null;
    }
    previo.cantidad += item.cantidad;
    previo.dias = Math.max(previo.dias, item.dias);
    if (item.notas && item.notas !== previo.notas) {
      previo.notas = previo.notas ? `${previo.notas}; ${item.notas}` : item.notas;
    }
  };

  for (const l of lineasEquipo) {
    acumular({
      equipoId: l.equipoId!,
      tipo: l.tipo === "EQUIPO_EXTERNO" ? "EXTERNO" : "PROPIO",
      cantidad: Math.round(l.cantidad),
      dias: l.dias,
      costoExterno: l.tipo === "EQUIPO_EXTERNO" ? l.costoUnitario : null,
      // Cuando la cotización cubre un faltante de inventario propio, el proveedor
      // queda en proveedorRentaId; es el mismo dato y el rider lo necesita igual.
      proveedorId:
        l.tipo === "EQUIPO_EXTERNO" ? (l.proveedorId ?? l.proveedorRentaId ?? null) : null,
      // Copia la nota del concepto de la cotización como semilla editable
      // (sin el prefijo interno "cat:…" que codifica la categoría).
      notas: notaVisibleDeCotizacion(l.notas),
    });
  }
  for (const c of equiposDePaquetes) {
    acumular({ equipoId: c.equipoId, tipo: "PROPIO", cantidad: c.cantidad, dias: c.dias, costoExterno: null, proveedorId: null, notas: null });
  }

  if (equiposAgrupados.size > 0) {
    await tx.proyectoEquipo.createMany({ data: [...equiposAgrupados.values()] });
  }

  // 2b. El equipo de tercero llega al proyecto con el proveedor y el costo que la
  // cotización ya traía: cada proveedor abre su renglón, con su cronología y su
  // monto, listo para volverse cuenta por pagar de un clic en finanzas. La deuda
  // no se formaliza sola —eso lo decide finanzas— pero tampoco se vuelve a teclear.
  await sincronizarProveedoresDeEquipos(
    tx,
    proy.id,
    [...equiposAgrupados.values()].filter((e) => e.tipo === "EXTERNO").map((e) => e.proveedorId),
  );

  // 4. Crear checklist base según tipo de servicio
  const tipoServicio = cot.tipoServicio || cot.trato?.tipoServicio;
  const checklistItems = tipoServicio === "RENTA" ? CHECKLIST_RENTA : CHECKLIST_BASE;
  await tx.proyectoChecklist.createMany({
    data: checklistItems.map((item, i) => ({
      proyectoId: proy.id,
      item,
      orden: i,
      completado: false,
    })),
  });

  // 4b. Para renta: copiar logística del trato al proyecto
  if (tipoServicio === "RENTA" && cot.trato?.ideasReferencias) {
    try {
      const rentaData = JSON.parse(cot.trato.ideasReferencias);
      if (rentaData && typeof rentaData === "object" && rentaData.nivelServicio) {
        await tx.proyecto.update({
          where: { id: proy.id },
          data: { logisticaRenta: cot.trato.ideasReferencias },
        });
      }
    } catch { /* ideasReferencias es texto plano, no JSON */ }
  }

  // 5. Crear una única CxC por el total del evento. Un patrocinio total o un
  // intercambio no cobra nada: una CxC de $0 solo sería ruido en finanzas.
  if (cot.granTotal > 0.01) await tx.cuentaCobrar.create({
    data: {
      clienteId: cot.clienteId,
      proyectoId: proy.id,
      cotizacionId: cot.id,
      concepto: `Total — ${proy.nombre}`,
      tipoPago: "TOTAL",
      monto: cot.granTotal,
      fechaCompromiso: proximoLunesTraEvento(fechaEvento),
      estado: "PENDIENTE",
    },
  });

  // 6. La fecha de gira se queda con su proyecto operativo. Va aquí y no en el
  // endpoint porque son dos los que crean proyecto (/aprobar y /generar-proyecto)
  // y el show no debe depender de por cuál se pasó. Si ya tenía proyecto no se
  // pisa: esa fecha ya se está operando en otro lado.
  if (cot.giraShowId) {
    await tx.giraShow.updateMany({
      where: { id: cot.giraShowId, proyectoId: null },
      data: { proyectoId: proy.id },
    });
  }

  // 7. Entrada en bitácora
  await tx.proyectoBitacora.create({
    data: {
      proyectoId: proy.id,
      usuarioId: usuario.id,
      tipo: "ACCION",
      contenido: `Proyecto creado automáticamente desde cotización ${cot.numeroCotizacion} por ${usuario.name ?? "sistema"}.`,
    },
  });

  return { id: proy.id, numeroProyecto: proy.numeroProyecto, yaExistia: false };
}
