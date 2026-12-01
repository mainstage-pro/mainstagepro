/**
 * cronologia-evento.ts — Cronología unificada de un proyecto para todos los documentos.
 *
 * Construye una lista de bloques en ORDEN CRONOLÓGICO ESTRICTO:
 *   1. Montaje (si es día aparte: bloque propio antes del evento; si es mismo día:
 *      se antepone a los ítems del Día 1)
 *   2. Día 1 (llamado, inicio, fin)
 *   3. Día 2 ...
 *   N. Día N
 *   N+1. Desmontaje (si es día aparte: bloque propio después del evento; si es mismo
 *      día: se agrega al final del último día)
 *
 * Se apoya en el modelo multi-día (`horariosEvento`) para dar los horarios por día.
 * Todos los PDFs deben usar esto para que la información esté completa y ordenada igual.
 */
import { diasEvento, horarioDeDia, fechaISOaDia } from "./fechas-evento";
import { fmt24to12, parseHora } from "./hora";
import { lugarLlamadoDe } from "./lugar-llamado";

/** Tipos de fila de `ProyectoBloqueTiempo`. Cada documento filtra por estos. */
export const TIPOS_BLOQUE = ["MONTAJE", "SOUNDCHECK", "PROGRAMA", "PROVEEDOR", "DESMONTAJE"] as const;
export type TipoBloque = (typeof TIPOS_BLOQUE)[number];

/**
 * Qué horarios derivados del proyecto (los que no son filas capturadas) acompañan
 * a los bloques:
 *   COMPLETA — llamado, salida de bodega, llegada, montaje, evento y desmontaje.
 *   EVENTO   — solo inicio y fin de cada día, como anclas del detalle del show.
 *   NINGUNA  — nada derivado; solo las filas capturadas.
 */
export type BaseCronologia = "COMPLETA" | "EVENTO" | "NINGUNA";

/**
 * Las dos logísticas que se leen por separado: la de la casa y la de cada
 * proveedor externo. Una sola captura, dos lecturas; cada bloque ya sabe qué es,
 * así que nadie recaptura lo mismo en dos lados.
 */
export type VistaCronologia = "LOGISTICA" | "PROVEEDORES";

export const VISTAS_CRONOLOGIA: Record<
  VistaCronologia,
  { titulo: string; descripcion: string; tipos: TipoBloque[]; base: BaseCronologia }
> = {
  LOGISTICA: {
    titulo: "Logística general",
    descripcion: "La jornada completa: llamado, salida de bodega, montaje, el correr del evento y desmontaje.",
    tipos: ["MONTAJE", "SOUNDCHECK", "PROGRAMA", "DESMONTAJE"],
    base: "COMPLETA",
  },
  PROVEEDORES: {
    titulo: "Logística de proveedores",
    descripcion: "Entrega, operación y recolección de cada proveedor externo.",
    tipos: ["PROVEEDOR"],
    base: "NINGUNA",
  },
};

/** Fila de `ProyectoBloqueTiempo` tal como viene de la BD. */
export type BloqueTiempo = {
  id: string;
  tipo: string;
  fase: string | null;
  proveedorEventoId: string | null;
  fecha: Date | string | null;
  horaInicio: string | null;
  horaFin: string | null;
  titulo: string;
  detalle: string | null;
  responsable: string | null;
  involucrados: string | null;
  orden: number;
};

export type ItemCronologia = {
  label: string;
  hora: string;
  /** Hora de término cuando el bloque es un rango; ausente si es un instante. */
  horaFin?: string | null;
  /** Fecha corta ("lun 5 jul") cuando aporta contexto; null si es obvia por el bloque. */
  fecha: string | null;
  /** Nota breve al lado (lugar, referencia). */
  nota: string | null;
  /** Ausente o "BASE" = horario del proyecto; lo demás viene de un ProyectoBloqueTiempo. */
  tipo?: TipoBloque | "BASE";
  /** Nombre del proveedor cuando el ítem es tipo PROVEEDOR. */
  proveedor?: string | null;
  responsable?: string | null;
  /** Qué momento de la jornada representa; dos ítems con el mismo momento son lo mismo. */
  momento?: MomentoJornada | null;
  /** "RESUMEN" = la generó el resumen del proyecto; ausente = fila capturada. */
  origen?: "RESUMEN";
};

export type BloqueCronologia = {
  titulo: string;
  /** Fecha del bloque (encabezado). */
  subtitulo: string | null;
  items: ItemCronologia[];
};

export type ProyectoCronologia = {
  fechaEvento: Date | string | null;
  fechasEvento: string | null;
  horariosEvento: string | null;
  horaInicioEvento: string | null;
  horaFinEvento: string | null;
  fechaMontaje: Date | string | null;
  /** Hora de llegada al venue para montar. */
  horaMontaje: string | null;
  /** Hora en que arranca el montaje ya en el venue. */
  horaInicioMontaje: string | null;
  /** Duración estimada del montaje (hrs) → término aproximado = inicio + duración. */
  duracionMontajeHrs: number | null;
  /** true = el montaje es un día adicional (día antes); false = mismo día del evento. */
  montajeDiaAparte?: boolean | null;
  horaSalidaBodega: string | null;
  /** Hora de inicio del desmontaje. */
  horaDesmontaje: string | null;
  /** Duración estimada del desmontaje (hrs) → término aproximado = inicio + duración. */
  duracionDesmontajeHrs?: number | null;
  /** true = el desmontaje es un día adicional (día después); false = mismo día (último día). */
  desmontajeDiaAparte?: boolean | null;
  /** Fecha del desmontaje cuando es día aparte. */
  fechaDesmontaje?: Date | string | null;
  llamadoBodega: Date | string | null;
  lugarLlamado: string | null;
  /** Punto de salida hacia el venue; no siempre es la bodega. */
  puntoSalidaBodega?: string | null;
  lugarEvento: string | null;
  /** JSON: nota libre por checkpoint del Itinerario de operaciones, keyed por CampoEditableItinerario. */
  notasItinerario?: string | null;
  /** JSON: fecha propia por checkpoint del Itinerario (si difiere de la fecha del bloque), keyed por CampoEditableItinerario. */
  fechasItinerario?: string | null;
};

/** "HH:MM" (UTC, 24h canónico) desde un DateTime; null si no hay. */
function horaDeDateTime(dt: Date | string | null | undefined): string | null {
  if (!dt) return null;
  try {
    return new Date(dt).toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "UTC",
    });
  } catch {
    return null;
  }
}

/** Suma horas (float) a una hora "HH:MM"; devuelve "HH:MM" o null. */
function sumarHoras(hhmm: string | null | undefined, horas: number | null | undefined): string | null {
  if (!hhmm || horas == null || !isFinite(horas)) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const total = Number(m[1]) * 60 + Number(m[2]) + Math.round(horas * 60);
  const min = ((total % 1440) + 1440) % 1440;
  const hh = Math.floor(min / 60);
  const mm = min % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/** Convierte "HH:MM" a 12 hrs con AM/PM. Deja intactos valores no numéricos (p.ej. "Por definir" o ya formateados). */
function horaAmPm(hhmm: string | null): string | null {
  if (!hhmm) return hhmm;
  if (!/^\d{1,2}:\d{2}$/.test(hhmm.trim())) return hhmm;
  return fmt24to12(hhmm.trim()) || hhmm;
}

/** "lun 5 jul" desde "YYYY-MM-DD" | Date | ISO. */
function fechaCorta(fecha: string | Date | null | undefined): string | null {
  if (!fecha) return null;
  const iso =
    typeof fecha === "string" && /^\d{4}-\d{2}-\d{2}$/.test(fecha)
      ? `${fecha}T12:00:00.000Z`
      : fecha;
  try {
    return new Date(iso).toLocaleDateString("es-MX", {
      timeZone: "UTC",
      weekday: "short",
      day: "numeric",
      month: "short",
    });
  } catch {
    return null;
  }
}

/** Minutos desde medianoche de una hora ya formateada ("9:30" o "7:00 AM"); null si no es una hora. */
function minutosDeHora(hora: string): number | null {
  const hhmm = parseHora(hora);
  if (!hhmm) return null;
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/**
 * Ordena los ítems de un bloque como transcurre la jornada, no como se capturaron.
 * La primera hora del bloque abre el día; lo que caiga antes de ella es madrugada
 * del día siguiente —así el fin del show a las 3 AM cierra la lista en vez de
 * encabezarla—. Lo que no trae hora se va al final.
 */
function ordenarPorReloj(items: ItemCronologia[]): ItemCronologia[] {
  const mins = items.map((it) => minutosDeHora(it.hora));
  const ancla = mins.find((m) => m != null);
  if (ancla == null) return items;
  return items
    .map((it, i) => {
      const m = mins[i];
      return { it, i, clave: m == null ? Infinity : m < ancla ? m + 1440 : m };
    })
    .sort((a, b) => a.clave - b.clave || a.i - b.i)
    .map((x) => x.it);
}

/** Convierte una fila de ProyectoBloqueTiempo en un ítem de la cronología. */
function bloqueAItem(b: BloqueTiempo, nombreProveedor?: string | null): ItemCronologia {
  const fase = b.fase ? b.fase.charAt(0) + b.fase.slice(1).toLowerCase() : null;
  const label = b.tipo === "PROVEEDOR" && fase ? `${fase} — ${nombreProveedor ?? b.titulo}` : b.titulo;
  return {
    label,
    hora: b.horaInicio || "Por definir",
    horaFin: b.horaFin,
    fecha: null,
    nota: b.detalle || b.involucrados || null,
    tipo: (b.tipo as TipoBloque) ?? "PROGRAMA",
    proveedor: b.tipo === "PROVEEDOR" ? nombreProveedor ?? null : null,
    responsable: b.responsable,
    momento: b.tipo === "PROVEEDOR" ? null : MOMENTO_DE_ACTIVIDAD[b.titulo.trim()] ?? null,
  };
}

/** Los momentos de la jornada que el resumen del proyecto ya conoce, en "HH:MM" 24h. */
export type HorariosResumen = {
  llamadoBodega: string | null;
  salidaBodega: string | null;
  llegadaVenue: string | null;
  inicioMontaje: string | null;
  finMontaje: string | null;
  inicioDesmontaje: string | null;
  finDesmontaje: string | null;
};

/** Un instante de la jornada, sin importar quién lo escribió. */
export type MomentoJornada = keyof HorariosResumen | "inicioEvento" | "finEvento";

/**
 * Qué momento de la jornada representa cada actividad de la plantilla de logística.
 * El resumen y la plantilla describen la misma jornada con otras palabras ("Traslado a
 * venue" es la salida de bodega), así que este mapa es lo que evita que el documento
 * imprima dos veces el mismo instante.
 */
export const MOMENTO_DE_ACTIVIDAD: Record<string, MomentoJornada> = {
  // "Llamado en bodega" es el título legado de la plantilla; se conserva para que
  // las filas ya capturadas con ese texto sigan deduplicando contra el derivado.
  "Llamado en bodega": "llamadoBodega",
  "Llamado": "llamadoBodega",
  "Traslado a venue": "salidaBodega",
  "Llegada a venue y descarga de equipos": "llegadaVenue",
  "Inicio de montaje": "inicioMontaje",
  "Fin de montaje": "finMontaje",
  "Inicio de evento": "inicioEvento",
  "Fin de evento": "finEvento",
  "Inicio de desmontaje": "inicioDesmontaje",
  "Fin de la jornada": "finDesmontaje",
};

/**
 * Deja una sola fila por momento de la jornada. Manda la fila capturada —trae
 * responsable e involucrados— salvo que haya nacido sin hora, en cuyo caso el resumen
 * la cubre. El lugar, que solo el resumen conoce, se hereda a la que sobrevive.
 */
function unaFilaPorMomento(items: ItemCronologia[]): ItemCronologia[] {
  const conHora = (it: ItemCronologia) => minutosDeHora(it.hora) != null;
  const capturados = new Map<MomentoJornada, ItemCronologia>();
  const derivados = new Map<MomentoJornada, ItemCronologia>();
  items.forEach((it) => {
    if (!it.momento) return;
    const porMomento = it.origen === "RESUMEN" ? derivados : capturados;
    const previo = porMomento.get(it.momento);
    if (!previo || (!conHora(previo) && conHora(it))) porMomento.set(it.momento, it);
  });

  const sobran = new Set<ItemCronologia>();
  capturados.forEach((capturado, momento) => {
    const derivado = derivados.get(momento);
    if (!derivado) return;
    const gana = conHora(capturado) ? capturado : derivado;
    const pierde = gana === capturado ? derivado : capturado;
    gana.nota = gana.nota ?? pierde.nota;
    sobran.add(pierde);
  });
  return items.filter((it) => !sobran.has(it));
}

/**
 * Traduce los campos sueltos de horario del proyecto a los momentos de la jornada.
 * Es la única fuente: de aquí comen la cronología de los PDFs y las filas de la
 * Logística general, para que nadie recapture lo que el resumen ya sabe.
 */
export function horariosResumen(p: ProyectoCronologia): HorariosResumen {
  return {
    llamadoBodega: horaDeDateTime(p.llamadoBodega),
    salidaBodega: p.horaSalidaBodega ?? null,
    llegadaVenue: p.horaMontaje ?? null,
    inicioMontaje: p.horaInicioMontaje ?? null,
    finMontaje: sumarHoras(p.horaInicioMontaje, p.duracionMontajeHrs),
    inicioDesmontaje: p.horaDesmontaje ?? null,
    finDesmontaje: sumarHoras(p.horaDesmontaje, p.duracionDesmontajeHrs),
  };
}

/**
 * Horarios de montaje/desmontaje que ya viven en el resumen del proyecto, listos para
 * enmarcar las actividades capturadas: `previos` abren la jornada y `posteriores` la
 * cierran. Así la pantalla de Logística general y los PDFs muestran lo mismo sin que
 * nadie recapture lo que el resumen ya sabe.
 */
export function derivadosLogistica(
  p: ProyectoCronologia,
  fase: "montaje" | "desmontaje",
  opts?: { interno?: boolean; diaAparte?: boolean },
): { previos: ItemCronologia[]; posteriores: ItemCronologia[] } {
  const interno = opts?.interno ?? true;
  const diaAparte = opts?.diaAparte ?? p.montajeDiaAparte === true;
  const h = horariosResumen(p);
  const previos: ItemCronologia[] = [];
  const posteriores: ItemCronologia[] = [];

  if (fase === "montaje") {
    const llamadoFecha = p.llamadoBodega ? fechaISOaDia(p.llamadoBodega) : null;
    const montajeFecha = p.fechaMontaje ? fechaISOaDia(p.fechaMontaje) : llamadoFecha;
    if (interno && (h.llamadoBodega || p.lugarLlamado)) {
      previos.push({
        label: "Llamado",
        hora: h.llamadoBodega ?? "Por definir",
        // Solo mostramos la fecha del llamado si el montaje es día aparte (contexto distinto al día del evento).
        fecha: diaAparte ? fechaCorta(llamadoFecha ?? montajeFecha) : null,
        nota: lugarLlamadoDe(p.lugarLlamado),
        tipo: "MONTAJE",
        momento: "llamadoBodega",
      });
    }
    if (interno && h.salidaBodega) {
      previos.push({ label: "Salida", hora: h.salidaBodega, fecha: null, nota: p.puntoSalidaBodega ?? null, tipo: "MONTAJE", momento: "salidaBodega" });
    }
    if (h.llegadaVenue) {
      previos.push({ label: "Llegada al venue", hora: h.llegadaVenue, fecha: null, nota: p.lugarEvento, tipo: "MONTAJE", momento: "llegadaVenue" });
    }
    if (h.inicioMontaje) {
      previos.push({
        label: "Inicio de montaje",
        hora: h.inicioMontaje,
        fecha: null,
        nota: h.llegadaVenue ? null : p.lugarEvento,
        tipo: "MONTAJE",
        momento: "inicioMontaje",
      });
    }
    if (h.finMontaje) {
      posteriores.push({ label: "Término aprox. de montaje", hora: h.finMontaje, fecha: null, nota: null, tipo: "MONTAJE", momento: "finMontaje" });
    }
  } else if (interno) {
    if (h.inicioDesmontaje) {
      previos.push({ label: "Inicio de desmontaje", hora: h.inicioDesmontaje, fecha: null, nota: null, tipo: "DESMONTAJE", momento: "inicioDesmontaje" });
    }
    if (h.finDesmontaje) {
      posteriores.push({ label: "Término aprox. de desmontaje", hora: h.finDesmontaje, fecha: null, nota: null, tipo: "DESMONTAJE", momento: "finDesmontaje" });
    }
  }

  [...previos, ...posteriores].forEach((it) => {
    it.hora = horaAmPm(it.hora) ?? it.hora;
    it.origen = "RESUMEN";
  });
  return { previos, posteriores };
}

/**
 * Construye la cronología ordenada del proyecto.
 * @param opts.interno  true (default) incluye logística de bodega (llamado, salida, desmontaje).
 *                      false = versión cliente: solo montaje en venue y horarios de cada día.
 * @param opts.bloques  Filas de ProyectoBloqueTiempo del proyecto. Se intercalan en el día
 *                      que les toca, entre el inicio y el fin del evento.
 * @param opts.tipos    Qué tipos de bloque incluir. Sin esto, entra la logística operativa
 *                      (todo menos PROVEEDOR): las ventanas de proveedor no son de la casa y
 *                      viven en su propia sección (`proveedoresConVentanas`). Es el filtro con
 *                      el que cada documento se queda solo con lo suyo (ej. solo SOUNDCHECK).
 * @param opts.nombresProveedor  id de ProveedorEvento → nombre, para etiquetar sus ventanas.
 * @param opts.base     Qué horarios derivados del proyecto acompañan a los bloques.
 *                      Sin esto entran todos (COMPLETA).
 */
export function construirCronologia(
  p: ProyectoCronologia,
  opts?: {
    interno?: boolean;
    bloques?: BloqueTiempo[];
    tipos?: TipoBloque[];
    nombresProveedor?: Record<string, string>;
    base?: BaseCronologia;
  },
): BloqueCronologia[] {
  const interno = opts?.interno ?? true;
  const base = opts?.base ?? "COMPLETA";
  // Los horarios derivados del proyecto (llamado, salida, montaje) solo acompañan a la
  // logística; las otras vistas se quedan con lo capturado para no repetir lo mismo.
  const conLogistica = base === "COMPLETA";
  const conEvento = base !== "NINGUNA";
  const dias = diasEvento(p.fechaEvento, p.fechasEvento);
  const bloques: BloqueCronologia[] = [];
  // Día (ISO) de cada bloque ya emitido, para saber dónde intercalar los rescatados.
  const claves: string[] = [];
  const agregar = (clave: string, bloque: BloqueCronologia) => {
    bloques.push(bloque);
    claves.push(clave);
  };

  // ── Bloques de tiempo capturados, agrupados por día ──
  const permitidos = opts?.tipos ?? VISTAS_CRONOLOGIA.LOGISTICA.tipos;
  const extras = (opts?.bloques ?? [])
    .filter((b) => permitidos.includes(b.tipo as TipoBloque))
    .sort((a, b) => a.orden - b.orden);
  const nombres = opts?.nombresProveedor ?? {};
  const diaDeBloque = (b: BloqueTiempo) => (b.fecha ? fechaISOaDia(b.fecha) : dias[0]);
  // Un bloque puede caer en un día que ningún encabezado cubre (ej. el proveedor que
  // entrega dos días antes); se rescatan al final para que nada quede invisible.
  const colocados = new Set<string>();
  const itemsExtra = (dia: string, tipos: TipoBloque[]): ItemCronologia[] =>
    extras
      .filter((b) => tipos.includes(b.tipo as TipoBloque) && diaDeBloque(b) === dia)
      .map((b) => {
        colocados.add(b.id);
        return bloqueAItem(b, b.proveedorEventoId ? nombres[b.proveedorEventoId] : null);
      });

  // ── Ítems de montaje ──
  // Orden cronológico: llamado → salida → llegada al venue →
  // inicio de montaje → término aproximado de montaje.
  const llamadoFecha = p.llamadoBodega ? fechaISOaDia(p.llamadoBodega) : null;
  const montajeFecha = p.fechaMontaje ? fechaISOaDia(p.fechaMontaje) : llamadoFecha;
  const desmontajeFecha = p.fechaDesmontaje ? fechaISOaDia(p.fechaDesmontaje) : null;

  // "Día aparte" es un hecho del calendario, no una casilla: si la fecha coincide
  // con la del evento, darle bloque propio partiría en dos una sola jornada y el
  // llamado saldría en ambas mitades. La fecha manda sobre la bandera.
  const montajeDiaAparte = p.montajeDiaAparte === true && !!montajeFecha && montajeFecha !== dias[0];
  const desmontajeDiaAparte =
    p.desmontajeDiaAparte === true && !!desmontajeFecha && desmontajeFecha !== dias[dias.length - 1];

  const derivMontaje = derivadosLogistica(p, "montaje", { interno, diaAparte: montajeDiaAparte });
  const itemsMontaje: ItemCronologia[] = conLogistica ? [...derivMontaje.previos] : [];
  const diaMontaje = (montajeDiaAparte ? montajeFecha : null) ?? dias[0];
  itemsMontaje.push(...itemsExtra(diaMontaje, ["MONTAJE"]));
  if (conLogistica) itemsMontaje.push(...derivMontaje.posteriores);

  // ── Ítems de desmontaje (solo interno) ──
  const derivDesmontaje = derivadosLogistica(p, "desmontaje", { interno, diaAparte: desmontajeDiaAparte });
  const itemsDesmontaje: ItemCronologia[] = conLogistica ? [...derivDesmontaje.previos] : [];
  if (interno) {
    const diaDesmontaje = (desmontajeDiaAparte ? desmontajeFecha : null) ?? dias[dias.length - 1];
    itemsDesmontaje.push(...itemsExtra(diaDesmontaje, ["DESMONTAJE"]));
  }
  if (conLogistica) itemsDesmontaje.push(...derivDesmontaje.posteriores);

  // ── Montaje como día adicional (antes de los días del evento) ──
  if (montajeDiaAparte && itemsMontaje.length) {
    agregar(montajeFecha ?? dias[0], { titulo: "Montaje", subtitulo: fechaCorta(montajeFecha), items: itemsMontaje });
  }

  // ── Bloques por día del evento ──
  const ultimoDia = dias.length - 1;
  // Llamado base para el día 1:
  //  - Montaje día aparte → null: el llamado ya se mostró en el bloque "Montaje" del día
  //    anterior; repetirlo en el día del evento duplicaría la misma hora y lugar. Si el
  //    día del evento tiene su propio llamado, se captura aparte en horariosEvento y
  //    horarioDeDia ya lo respeta (gana sobre este valor base).
  //  - Montaje el mismo día → null: el llamado ya se antepone al día 1 dentro de itemsMontaje
  //    ("Llamado"), así que no se repite.
  const baseLlamadoDia1 = null;
  dias.forEach((fecha, i) => {
    const h = horarioDeDia(fecha, i, dias, p.horariosEvento, {
      inicio: p.horaInicioEvento,
      fin: p.horaFinEvento,
      llamado: baseLlamadoDia1,
      montaje: null,
    });
    const items: ItemCronologia[] = [];
    // Montaje el mismo día → se antepone al día 1 (no cuenta como día adicional).
    if (!montajeDiaAparte && i === 0) {
      items.push(...itemsMontaje);
    }
    if (conLogistica && interno && h.llamado) {
      items.push({ label: "Llamado", hora: h.llamado, fecha: null, nota: lugarLlamadoDe(p.lugarLlamado), tipo: "MONTAJE", momento: "llamadoBodega", origen: "RESUMEN" });
    }
    if (conLogistica && interno && i > 0 && h.aplicaMontaje && h.montaje) {
      items.push({ label: "Montaje", hora: h.montaje, fecha: null, nota: p.lugarEvento, tipo: "MONTAJE", origen: "RESUMEN" });
    }
    if (conEvento && h.inicio) {
      items.push({ label: "Inicio del evento", hora: h.inicio, fecha: null, nota: p.lugarEvento, momento: "inicioEvento", origen: "RESUMEN" });
    }
    // El detalle del día (soundcheck, programa, ventanas de proveedor) vive entre el
    // inicio y el fin del evento, que es donde ocurre.
    items.push(...itemsExtra(fecha, interno ? ["SOUNDCHECK", "PROGRAMA", "PROVEEDOR"] : ["PROGRAMA"]));
    if (conEvento && h.fin) {
      items.push({ label: "Fin del evento", hora: h.fin, fecha: null, nota: null, momento: "finEvento", origen: "RESUMEN" });
    }
    // Desmontaje el mismo día → se agrega al final del último día del evento.
    if (!desmontajeDiaAparte && i === ultimoDia) {
      items.push(...itemsDesmontaje);
    }
    if (items.length) {
      agregar(fecha, {
        titulo: dias.length > 1 ? `Día ${i + 1}` : "Día del evento",
        subtitulo: fechaCorta(fecha),
        items,
      });
    }
  });

  // ── Desmontaje como día adicional (después de los días del evento) ──
  if (desmontajeDiaAparte && itemsDesmontaje.length) {
    agregar(desmontajeFecha ?? dias[dias.length - 1], {
      titulo: "Desmontaje",
      subtitulo: fechaCorta(desmontajeFecha),
      items: itemsDesmontaje,
    });
  }

  // ── Rescate: bloques en días que ningún encabezado cubrió ──
  // Típico del proveedor que entrega dos días antes o recoge al día siguiente.
  const sueltos = extras.filter((b) => !colocados.has(b.id) && (interno || b.tipo === "PROGRAMA"));
  const porDia = new Map<string, BloqueTiempo[]>();
  sueltos.forEach((b) => {
    const dia = diaDeBloque(b);
    porDia.set(dia, [...(porDia.get(dia) ?? []), b]);
  });
  [...porDia.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .forEach(([dia, filas]) => {
      const bloque: BloqueCronologia = {
        titulo: dia < dias[0] ? "Antes del evento" : "Después del evento",
        subtitulo: fechaCorta(dia),
        items: filas.map((b) => bloqueAItem(b, b.proveedorEventoId ? nombres[b.proveedorEventoId] : null)),
      };
      const pos = claves.findIndex((c) => c > dia);
      if (pos === -1) {
        bloques.push(bloque);
        claves.push(dia);
      } else {
        bloques.splice(pos, 0, bloque);
        claves.splice(pos, 0, dia);
      }
    });

  bloques.forEach((b) => {
    b.items.forEach((it) => {
      it.hora = horaAmPm(it.hora) ?? it.hora;
      if (it.horaFin) it.horaFin = horaAmPm(it.horaFin);
    });
    b.items = ordenarPorReloj(unaFilaPorMomento(b.items));
  });

  return bloques;
}

/** Una ventana de participación del proveedor (instalación, operación o recolección), lista para imprimir. */
export type VentanaProveedor = {
  fase: string;
  /** "Instalación", "Operación"… */
  titulo: string;
  /** "sáb 21 nov"; null si el bloque no trae fecha. */
  fecha: string | null;
  /** 12 h ("7:00 AM"); null = por definir. */
  hora: string | null;
  horaFin: string | null;
  detalle: string | null;
  responsable: string | null;
};

const ORDEN_FASE: Record<string, number> = { INSTALACION: 0, OPERACION: 1, RECOLECCION: 2 };
const TITULO_FASE: Record<string, string> = { INSTALACION: "Instalación", OPERACION: "Operación", RECOLECCION: "Recolección" };

/**
 * Las ventanas de cada proveedor externo, agrupadas por `proveedorEventoId` y en el
 * orden en que ocurren (instalación → operación → recolección). Es la otra lectura de
 * la misma captura: la cronología operativa ya no las trae, así que la sección de
 * proveedores de cada documento sale de aquí.
 */
export function ventanasPorProveedor(bloques: BloqueTiempo[] | null | undefined): Record<string, VentanaProveedor[]> {
  const out: Record<string, VentanaProveedor[]> = {};
  (bloques ?? [])
    .filter((b) => b.tipo === "PROVEEDOR" && b.proveedorEventoId)
    .sort(
      (a, b) =>
        (ORDEN_FASE[a.fase ?? ""] ?? 9) - (ORDEN_FASE[b.fase ?? ""] ?? 9) || a.orden - b.orden,
    )
    .forEach((b) => {
      const fase = b.fase ?? "";
      (out[b.proveedorEventoId!] ??= []).push({
        fase,
        titulo: TITULO_FASE[fase] ?? b.titulo,
        fecha: b.fecha ? fechaCorta(fechaISOaDia(b.fecha)) : null,
        hora: b.horaInicio ? horaAmPm(b.horaInicio) : null,
        horaFin: b.horaFin ? horaAmPm(b.horaFin) : null,
        detalle: b.detalle || b.involucrados || null,
        responsable: b.responsable || null,
      });
    });
  return out;
}
