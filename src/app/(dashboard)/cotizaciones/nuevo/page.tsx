"use client";

import React, { useEffect, useState, useMemo, useCallback, Suspense, useRef } from "react";
import { useConfirm } from "@/components/Confirm";
import { useRouter, useSearchParams } from "next/navigation";
import { calcularDescuentoVolumen, calcularDescuentoMultidia, formatCurrency, formatPct } from "@/lib/cotizador";
import { DESCUENTO_B2B, IVA, VIABILIDAD, JORNADA_LABELS } from "@/lib/constants";
import { getSugerenciasTecnicos } from "@/lib/sugerencias-tecnicos";
import { DISCIPLINA_LABELS, DISCIPLINA_COLORS } from "@/lib/disciplinaColors";
import { agruparRolesTecnicos, tarifaRol, nivelEfectivo, rolUsaNivel, rolUsaJornada, JORNADAS_ROL, JORNADA_ROL_LABELS, NIVELES_ROL } from "@/lib/rolesTecnicos";
import { diasEvento } from "@/lib/fechas-evento";
import { personasDeCotizacion } from "@/lib/viaticos";
import VenuePicker from "@/components/ui/VenuePicker";
import NumSelect from "@/components/ui/NumSelect";
import { Combobox } from "@/components/Combobox";
import { useToast } from "@/components/Toast";
import { MiniaturaLinea } from "@/components/MiniaturaLinea";
import { Sparkles, Package, SlidersHorizontal, AlertTriangle, Ban, Utensils, Bus, BedDouble, File, FileText, BarChart3, Paperclip, type LucideIcon } from "lucide-react";
import { getEquipoDisplayName } from "@/lib/equipoNombre";
import { coincide } from "@/lib/buscar";
import SelectorEquipoCascada, { agruparEquiposPorCategoria } from "@/components/SelectorEquipoCascada";
import { esEquipoDeTercero } from "@/lib/equipo-tipos";
import { MODALIDADES_PATROCINIO, MODALIDAD_PATROCINIO_LABEL, MODALIDAD_PATROCINIO_HINT, cobraOperativo, type ModalidadPatrocinio } from "@/lib/patrocinio";

// ─── Tipos ───────────────────────────────────────────────────────────────────
interface Equipo {
  id: string;
  descripcion: string;
  marca: string | null;
  modelo: string | null;
  tipo: string; // PROPIO | EXTERNO
  precioRenta: number;
  costoProveedor: number | null;
  cantidadTotal: number;
  imagenUrl: string | null;
  proveedorDefaultId: string | null;
  categoria: { id: string; nombre: string; orden: number; disciplina?: string | null };
  proveedoresPrecios: { precio: number; proveedor: { id: string; nombre: string; empresa: string | null; prioridad: number } }[];
}

interface LineaOcasional {
  id: string;
  descripcion: string;
  cantidad: number;
  dias: number;
  precioUnitario: number;
  subtotal: number;
}

interface RolTecnico {
  id: string;
  nombre: string;
  disciplina?: string | null;
  tipoPago: string;
  tarifaAAACorta: number | null; tarifaAAAMedia: number | null; tarifaAAALarga: number | null;
  tarifaAACorta: number | null;  tarifaAAMedia: number | null;  tarifaAALarga: number | null;
  tarifaACorta: number | null;   tarifaAMedia: number | null;   tarifaALarga: number | null;
  tarifaPlanaAAA: number | null; tarifaPlanaAA: number | null;  tarifaPlanaA: number | null;
  tarifaHoraAAA: number | null;  tarifaHoraAA: number | null;   tarifaHoraA: number | null;
}

interface LineaEquipo {
  id: string; equipoId: string; descripcion: string; marca: string; modelo: string;
  cantidad: number; dias: number; precioUnitario: number; subtotal: number;
  categoria: string; // nombre de la categoría para subsecciones
  notas: string;     // nota libre por concepto (SIEMPRE editable por el usuario, nunca se autollena)
  deficit?: { cantidadPropia: number; cantidadExterna: number; proveedorRentaId: string | null; notasInternas: string | null } | null;
}

// Paquete/producto armado agregado como UN concepto (no expandido en equipos sueltos).
// `componentes` = equipos que lo integran por 1 unidad de paquete → se usan para contar
// disponibilidad de inventario y al convertir a proyecto, sin aparecer como líneas sueltas.
interface LineaPaquete {
  id: string; productoId: string; nombre: string;
  cantidad: number; dias: number; precioUnitario: number; subtotal: number;
  componentes: { equipoId: string; cantidad: number }[];
  categoria: string;
}

// Ítem genérico para el selector en cascada de productos/paquetes.
interface CascadeItem {
  id: string;
  nombre: string;
  sub: string | null;      // subtítulo (rango de personas, resumen, etc.)
  precio: number | null;   // precio a mostrar (null = "INCLUYE")
  imagenUrl: string | null;
}

// ─── Helpers de codificación notas ────────────────────────────────────────────
// Formato en DB: "cat:XXX" | "cat:XXX|nota:YYY" | null
function extractUserNote(raw: string | null | undefined): string {
  if (!raw) return "";
  const part = raw.split("|").find(p => p.startsWith("nota:"));
  return part ? part.slice(5) : "";
}
function buildNotasValue(categoria: string, nota: string): string | null {
  const c = categoria ? `cat:${categoria}` : "";
  const n = nota.trim() ? `nota:${nota.trim()}` : "";
  if (c && n) return `${c}|${n}`;
  if (c) return c;
  if (n) return n;
  return null;
}

interface LineaExterno {
  id: string; equipoId: string; descripcion: string; marca: string; modelo: string;
  cantidad: number; dias: number;
  precioUnitario: number; // precio al cliente
  costoProveedor: number;  // costo que nos cobra el proveedor
  subtotal: number;        // precioUnitario × cantidad × días
  costoTotal: number;      // costoProveedor × cantidad × días (para viabilidad)
  proveedorId: string | null; // proveedor por defecto del equipo → se transfiere al proyecto
  categoria: string;       // categoría del equipo (para integrarlo a su sección en el PDF)
}

interface LineaOp {
  id: string; rolTecnicoId: string; descripcion: string;
  nivel: string; jornada: string; cantidad: number; dias: number;
  precioUnitario: number; subtotal: number;
}

interface LineaDJ {
  id: string; nivel: string; horas: number; tarifa: number; subtotal: number;
}

interface LineaLogistica {
  id: string; tipo: "COMIDA" | "TRANSPORTE" | "HOSPEDAJE";
  concepto: string; precioUnitario: number; cantidad: number; dias: number; subtotal: number;
}

// Paquete comercial del catálogo (incluye equipos, productos armados y conceptos operativos).
// Al agregarlo desde el descubrimiento se DESGLOSA en líneas individuales de la cotización.
interface PaqueteCat {
  id: string;
  nombre: string;
  tipoEvento: string;
  rangoPersonas: string | null;
  resumen: string | null;
  imagenes: { url: string }[];
  items: {
    cantidad: number;
    tipo: string; // EQUIPO | PRODUCTO
    equipo: { id: string; descripcion: string; marca: string | null; modelo: string | null; precioRenta: number; categoria: { id: string; nombre: string } | null } | null;
    producto: { id: string; nombre: string; categoria: string | null; precioFinal: number; items: { cantidad: number; equipo: { id: string; descripcion: string; marca: string | null; modelo: string | null } }[] } | null;
  }[];
  conceptos: {
    tipo: string; // OPERACION_TECNICA | TRANSPORTE | HOSPEDAJE | COMIDA | OTRO
    descripcion: string;
    rolTecnicoId: string | null;
    rolTecnico: { id: string; nombre: string } | null;
    nivel: string | null;
    jornada: string | null;
    cantidad: number;
    dias: number;
    precioUnitario: number;
  }[];
}

interface JornadaSlot {
  id: string;
  rolId: string;
  rolNombre: string;
  cantidad: number;
  nivel: string;    // AAA | AA | A
  jornada: string;  // CORTA | MEDIA | LARGA
  tarifa: number;
}

interface Jornada {
  id: string;
  fecha: string;   // YYYY-MM-DD
  tipo: string;    // MONTAJE | OPERACION | DESMONTAJE | OTRO
  slots: JornadaSlot[];
}

// ─── Constantes ───────────────────────────────────────────────────────────────

// Precio de UNA comida para UNA persona: cuántas se dan al día lo dice el cuadro de
// viáticos, no el concepto.
const CONCEPTOS_COMIDA = [
  { label: "Comida corrida", precio: 150 },
  { label: "Desayuno", precio: 120 },
  { label: "Cena", precio: 150 },
  { label: "Box lunch", precio: 180 },
];
const CONCEPTOS_TRANSPORTE = [
  { label: "Gasolina (corta)", precio: 250 },
  { label: "Gasolina (media)", precio: 500 },
  { label: "Gasolina (larga)", precio: 1000 },
  { label: "Gasolina (foránea)", precio: 1500 },
  { label: "Gasolina (muy foránea)", precio: 2000 },
  { label: "Casetas", precio: 0 },
  { label: "Otros gastos", precio: 0 },
];
const CONCEPTOS_HOSPEDAJE = [
  { label: "Habitación doble", precio: 1200 },
  { label: "Habitación sencilla", precio: 1500 },
  { label: "Viáticos por elemento", precio: 500 },
];

function uid() { return Math.random().toString(36).slice(2); }

function getRolTarifa(rol: RolTecnico, nivel: string, jornada: string): number {
  return tarifaRol(rol, nivelEfectivo(rol.tipoPago, nivel), jornada);
}

const SEMAFORO_STYLE: Record<string, { border: string; text: string; bg: string; label: string }> = {
  IDEAL:    { border: "border-green-500",  text: "text-green-400",  bg: "bg-green-900/20",  label: "IDEAL" },
  REGULAR:  { border: "border-yellow-500", text: "text-yellow-400", bg: "bg-yellow-900/20", label: "REGULAR" },
  MINIMO:   { border: "border-orange-500", text: "text-orange-400", bg: "bg-orange-900/20", label: "MÍNIMO" },
  RIESGO:   { border: "border-[#333]",    text: "text-gray-400",    bg: "bg-[#0f0f0f]",    label: "Riesgo" },
};

// ─── Subcomponente de sección ─────────────────────────────────────────────────
function Seccion({ titulo, children, hint }: { titulo: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="ms-card p-5">
      <div className="flex items-center gap-3 mb-4">
        <h2 className="text-sm font-semibold text-[#B3985B] uppercase tracking-wider">{titulo}</h2>
        {hint && <span className="text-gray-600 text-xs">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

// ─── Nota por concepto de equipo propio ───────────────────────────────────────
function ConceptoNotaEditor({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="px-4 pb-2">
      {!open && !value && (
        <button
          onClick={() => setOpen(true)}
          className="text-[10px] text-[#444] hover:text-[#B3985B] transition-colors"
        >
          + nota de montaje
        </button>
      )}
      {(open || value) && (
        <input
          autoFocus={open && !value}
          value={value}
          onChange={e => onChange(e.target.value)}
          onBlur={() => { if (!value) setOpen(false); }}
          placeholder="Nota de montaje / particularidades..."
          className="w-full bg-transparent text-xs text-[#6b7280] placeholder-[#333] border-b border-[#1e1e1e] focus:border-[#B3985B]/40 focus:outline-none focus:text-white transition-colors py-0.5"
        />
      )}
    </div>
  );
}

function Input({ label, ...props }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div>
      <label className="block text-xs text-gray-400 mb-1">{label}</label>
      <input
        {...props}
        className="w-full bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
      />
    </div>
  );
}


// ─── Componente principal ─────────────────────────────────────────────────────
function CotizadorForm() {
  const confirm = useConfirm();
  const toast = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();
  const tratoId = searchParams.get("tratoId") ?? "";
  const clienteId = searchParams.get("clienteId") ?? "";
  const editId = searchParams.get("editId") ?? ""; // ID de cotización existente (modo edición)

  const [equipos, setEquipos] = useState<Equipo[]>([]);
  const [roles, setRoles] = useState<RolTecnico[]>([]);
  const [tipoCliente, setTipoCliente] = useState("POR_DESCUBRIR");
  const [clienteNombre, setClienteNombre] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // IDs resueltos (para modo edición)
  const [resolvedTratoId, setResolvedTratoId] = useState(tratoId);
  const [resolvedClienteId, setResolvedClienteId] = useState(clienteId);

  // ── Selector manual de cliente (cuando no vienen params en URL) ──
  const noParams = !tratoId && !clienteId && !editId;
  const [manualClienteId, setManualClienteId] = useState("");
  const [manualClienteNombre, setManualClienteNombre] = useState("");
  const [manualClienteQuery, setManualClienteQuery] = useState("");
  const [manualClienteResults, setManualClienteResults] = useState<{id:string;nombre:string;empresa:string|null}[]>([]);
  const [manualClienteOpen, setManualClienteOpen] = useState(false);
  const [manualTratoId, setManualTratoId] = useState("");
  const [manualTratos, setManualTratos] = useState<{id:string;tipoEvento:string|null;nombreEvento:string|null}[]>([]);
  const [clienteSelectorError, setClienteSelectorError] = useState(false);

  // Briefing del trato (solo lectura en cotizador)
  const [tratoNotas, setTratoNotas] = useState<string | null>(null);
  const [tratoArchivos, setTratoArchivos] = useState<Array<{ id: string; nombre: string; url: string; tipo: string }>>([]);
  const [tratoFormEstado, setTratoFormEstado] = useState<string | null>(null);
  // Equipos/categorías seleccionados en el descubrimiento del trato: { categorias: CategoriaEquipo IDs, equipos: Equipo IDs }
  // `extras` = equipos escritos a mano en el descubrimiento (no existen en inventario);
  // se agregan como conceptos ocasionales con precio editable.
  const [equiposInteres, setEquiposInteres] = useState<{ categorias: string[]; equipos: string[]; cantidades: Record<string, number>; extras: { id: string; nombre: string; categoria?: string; cantidad?: number }[]; productos: { id: string; cantidad?: number }[]; paquetes: { id: string; cantidad?: number }[] }>({ categorias: [], equipos: [], cantidades: {}, extras: [], productos: [], paquetes: [] });
  // Precio capturado por cada extra antes de agregarlo, y los extras ya agregados.
  const [extrasPrecios, setExtrasPrecios] = useState<Record<string, string>>({});
  const [extrasAgregados, setExtrasAgregados] = useState<string[]>([]);
  // Catálogo de paquetes/productos (para expandir en líneas de equipo al agregarlos).
  const [productosCatalogo, setProductosCatalogo] = useState<Array<{ id: string; nombre: string; categoria: string | null; imagenUrl: string | null; precioFinal: number; items: { cantidad: number; equipo: { id: string; descripcion: string; marca: string | null; modelo: string | null; precioRenta: number } }[] }>>([]);
  const [paquetesAgregados, setPaquetesAgregados] = useState<string[]>([]);
  // Adicionales del catálogo con su composición (equipos/productos que bajan a la cotización).
  const [adicionalesCatalogo, setAdicionalesCatalogo] = useState<Array<{ id: string; nombre: string; composicion: { tipo: string; referenciaId: string; cantidad: number; obligatorio: boolean }[] }>>([]);
  // Catálogo de accesorios (primera clase). En cotización el precio es del contexto:
  // se precarga precioRenta (0 si null) y es editable como cualquier adicional.
  const [accesoriosCatalogo, setAccesoriosCatalogo] = useState<Array<{ id: string; nombre: string; marca: string | null; modelo: string | null; categoria: { nombre: string } | null; precioRenta: number | null }>>([]);
  // IDs de adicionales que el descubrimiento marcó como de interés (viven en el trato).
  const [adicionalesInteres, setAdicionalesInteres] = useState<string[]>([]);
  const [adicionalesAgregados, setAdicionalesAgregados] = useState<string[]>([]);
  // Selección de líneas opcionales por adicional (las obligatorias van siempre): { adicionalId → Set(idx) }
  const [adicionalOpcSel, setAdicionalOpcSel] = useState<Record<string, number[]>>({});
  // Catálogo de paquetes comerciales (para desglosar en líneas al agregarlos desde el descubrimiento).
  const [paquetesCatalogo, setPaquetesCatalogo] = useState<PaqueteCat[]>([]);
  const [paquetesExpandidos, setPaquetesExpandidos] = useState<string[]>([]);
  // Paquete comercial base de esta cotización (Opción A: uno solo) — su render se muestra en la presentación.
  const [paqueteBaseId, setPaqueteBaseId] = useState<string>("");
  // Precios especiales del cliente: { equipoId → precio }
  const [preciosCliente, setPreciosCliente] = useState<Record<string, number>>({});
  // Precio original de lista al momento de registrar el especial: { equipoId → precioOriginal }
  const [preciosClienteOriginal, setPreciosClienteOriginal] = useState<Record<string, number | null>>({});
  const [guardandoPrecio, setGuardandoPrecio] = useState<string | null>(null);
  const [asistentesEstimados, setAsistentesEstimados] = useState<number | null>(null);
  const [evento, setEvento] = useState({
    nombreEvento: "",
    tipoEvento: "MUSICAL",
    tipoServicio: "",
    fechaEvento: "",
    lugarEvento: "",
    venueId: null as string | null,
    horaInicioEvento: "",
    horaFinEvento: "",
    horasOperacion: "8",
    diasEquipo: "1",
    diasOperacion: "1",
  });

  // Líneas
  const [lineasEquipo, setLineasEquipo] = useState<LineaEquipo[]>([]);
  // Trazabilidad de sustituciones de equipo vs el paquete base / lista original.
  const [sustituciones, setSustituciones] = useState<{ base: string; final: string; deltaPrecio: number; fecha: string }[]>([]);
  const [swapLineaId, setSwapLineaId] = useState<string | null>(null);
  const [lineasPaquete, setLineasPaquete] = useState<LineaPaquete[]>([]);
  const [lineasExterno, setLineasExterno] = useState<LineaExterno[]>([]);
  const [lineasOp, setLineasOp] = useState<LineaOp[]>([]);
  const [lineasDJ, setLineasDJ] = useState<LineaDJ[]>([]);
  const [lineasLog, setLineasLog] = useState<LineaLogistica[]>([]);

  // Notas por categoría de equipo
  const [notasSecciones, setNotasSecciones] = useState<Record<string, string>>({});
  // La nota vive aparte de las líneas: si ya no queda ninguna línea de esa categoría
  // su input desaparece de la UI y la nota quedaría huérfana para siempre.
  const notasSeccionesVigentes = () => {
    const cats = new Set([...lineasEquipo, ...lineasPaquete].map(l => l.categoria || "Sin categoría"));
    return Object.fromEntries(Object.entries(notasSecciones).filter(([cat, v]) => cats.has(cat) && v?.trim()));
  };

  // Selectores rápidos

  const [selEq, setSelEq] = useState(""); const [selEqCant, setSelEqCant] = useState("1"); const [selEqDias, setSelEqDias] = useState("1");
  // Caja de "Equipos propios": pestaña equipo individual (default) / producto armado / paquete comercial
  const [equipoTab, setEquipoTab] = useState<"individual" | "producto" | "paquete">("individual");
  const [selPaq, setSelPaq] = useState(""); const [selPaqCant, setSelPaqCant] = useState("1");
  const [selPaqCom, setSelPaqCom] = useState(""); const [selPaqComCant, setSelPaqComCant] = useState("1");
  const [selExt, setSelExt] = useState(""); const [selExtCant, setSelExtCant] = useState("1"); const [selExtDias, setSelExtDias] = useState("1");
  const [selRol, setSelRol] = useState(""); const [selRolJornada, setSelRolJornada] = useState("CORTA"); const [selRolCant, setSelRolCant] = useState("1"); const [selRolNivel, setSelRolNivel] = useState("AAA");
  const [selDJHoras, setSelDJHoras] = useState("4"); const [selDJNivel, setSelDJNivel] = useState("AAA"); const [selDJTarifa, setSelDJTarifa] = useState("");
  const [logConcepto, setLogConcepto] = useState({ COMIDA: CONCEPTOS_COMIDA[0].label, TRANSPORTE: CONCEPTOS_TRANSPORTE[0].label, HOSPEDAJE: CONCEPTOS_HOSPEDAJE[0].label });
  const [logPrecio, setLogPrecio] = useState({ COMIDA: String(CONCEPTOS_COMIDA[0].precio), TRANSPORTE: String(CONCEPTOS_TRANSPORTE[0].precio), HOSPEDAJE: String(CONCEPTOS_HOSPEDAJE[0].precio) });
  const [logCant, setLogCant] = useState({ COMIDA: "1", TRANSPORTE: "1", HOSPEDAJE: "1" });
  const [logDias, setLogDias] = useState({ COMIDA: "1", TRANSPORTE: "1", HOSPEDAJE: "1" });

  // Cuadro de viáticos: la gente de casa que va al evento. Vacío = el número que sale
  // de los puestos cotizados; con valor, el vendedor lo ajustó a mano.
  const [personasViaticosManual, setPersonasViaticosManual] = useState("");
  const [comidasPorDia, setComidasPorDia] = useState("1");

  // Proveedores para selector en modal nuevo equipo
  const [proveedores, setProveedores] = useState<Array<{ id: string; nombre: string; telefono: string | null }>>([]);
  const [showConfirmDisp, setShowConfirmDisp] = useState(false);

  // ── Déficit de stock propio ──
  const [deficitInfo, setDeficitInfo] = useState<{
    equipoId: string; lineaId: string; stockPropio: number; deficit: number;
  } | null>(null);
  const [deficitProveedores, setDeficitProveedores] = useState<{ precio: number; proveedor: { id: string; nombre: string; empresa: string | null; prioridad: number } }[]>([]);

  // Nuevos: modal nuevo equipo proveedor + adicionales
  const [showNuevoEqModal, setShowNuevoEqModal] = useState(false);
  const [nuevoEqForm, setNuevoEqForm] = useState({ descripcion: "", marca: "", categoriaId: "", precioRenta: "", costoProveedor: "", cantidadTotal: "1", proveedorId: "" });
  const [guardandoEq, setGuardandoEq] = useState(false);
  const [showNuevoEqPropioModal, setShowNuevoEqPropioModal] = useState(false);
  const [nuevoEqPropioForm, setNuevoEqPropioForm] = useState({ tipo: "PROPIO", marca: "", modelo: "", descripcion: "", precioRenta: "", categoriaId: "", costoProveedor: "", proveedorId: "", cantidadTotal: "1" });
  const [nuevoEqPropioDescEditado, setNuevoEqPropioDescEditado] = useState(false);
  const [guardandoEqPropio, setGuardandoEqPropio] = useState(false);
  const [lineasOcasional, setLineasOcasional] = useState<LineaOcasional[]>([]);
  const [jornadasPlan, setJornadasPlan] = useState<Jornada[]>([]);
  // Selector pendiente por jornada (antes de hacer clic en Agregar)
  const [pendingSlots, setPendingSlots] = useState<Record<string, { rolId: string; nivel: string; jornada: string; cantidad: string }>>({});
  const [zonaEvento, setZonaEvento] = useState<"LOCAL"|"BAJIO"|"NACIONAL">("LOCAL");
  const [numTecnicosZona, setNumTecnicosZona] = useState(0);
  const [selOcDesc, setSelOcDesc] = useState("");
  const [selOcPrecio, setSelOcPrecio] = useState("");
  const [selOcCant, setSelOcCant] = useState("1");
  const [selOcDias, setSelOcDias] = useState("1");
  // Selector de accesorios (catálogo primera clase)
  const [selAcc, setSelAcc] = useState("");
  const [selAccPrecio, setSelAccPrecio] = useState("");
  const [selAccCant, setSelAccCant] = useState("1");
  const [selAccDias, setSelAccDias] = useState("1");
  // Comisión interna / Gastos de producción
  const [gastosActivo, setGastosActivo] = useState(false);
  const [gastosEsMonto, setGastosEsMonto] = useState(false); // false=%, true=$
  const [gastosValor, setGastosValor] = useState("10"); // default 10%

  // ─── Descuentos ───────────────────────────────────────────────────────────────
  const [volumenActivo, setVolumenActivo]         = useState(false);
  // Guard: inicializar en true si ya estamos en modo edición, para bloquear
  // los auto-efectos desde el primer render (antes de que cargue la Promise).
  const [volumenManualToggle, setVolumenManualToggle] = useState(() => Boolean(editId));
  const [b2bActivo, setB2bActivo]                 = useState(false);
  const [b2bManualToggle, setB2bManualToggle]     = useState(() => Boolean(editId));
  const [manualActivo, setManualActivo]           = useState(false);
  const [manualEsMonto, setManualEsMonto]         = useState(false); // false=%, true=$
  const [manualValor, setManualValor]             = useState("");
  const [manualRazon, setManualRazon]             = useState("");
  // ─── Patrocinio (no es descuento: es la naturaleza de la cotización) ─────────
  const [patroModalidad, setPatroModalidad]       = useState<ModalidadPatrocinio | null>(null);
  const [patroContra, setPatroContra]             = useState("");
  const [patroValorRecibido, setPatroValorRecibido] = useState("");
  const esPatro = patroModalidad !== null;
  const [pagoAnticipadoActivo, setPagoAnticipadoActivo] = useState(false);
  const [pagoAnticipadoFecha, setPagoAnticipadoFecha]   = useState("");
  const [pagoAnticipadoTexto, setPagoAnticipadoTexto]   = useState("");
  // Config de descuentos (cargados del servidor)
  const [cfgUmbralVolumen, setCfgUmbralVolumen]   = useState(30000);
  const [cfgPctVolumen, setCfgPctVolumen]         = useState(10);
  const [cfgPctB2b, setCfgPctB2b]               = useState(10);
  const [cfgPctAnticipado, setCfgPctAnticipado]   = useState(10);
  const [cfgMaxManual, setCfgMaxManual]           = useState(30);
  const [cfgTextoAnticipado, setCfgTextoAnticipado] = useState("Si realizas el pago total del servicio antes de la fecha límite, aplicamos un descuento adicional del {pct}% sobre equipos Mainstage.");
  // Descuentos preservados de cotizaciones antiguas (sin control de UI)
  const [dMultidiaPreservado, setDMultidiaPreservado] = useState(0);
  const [dEspecialPreservado, setDEspecialPreservado] = useState(0);
  const [dPatrocinioPreservado, setDPatrocinioPreservado] = useState(0);
  const [dEspecialNotaPreservada, setDEspecialNotaPreservada] = useState<string | null>(null);
  const [dPatrocinioNotaPreservada, setDPatrocinioNotaPreservada] = useState<string | null>(null);
  const [dFijoPreservado, setDFijoPreservado]     = useState(0); // desc fijo $ legacy
  const [aplicaIva, setAplicaIva] = useState(false);
  const [incluirChofer, setIncluirChofer] = useState(false);
  const [observaciones, setObservaciones] = useState("");

  // ── Auto-save (solo modo edición) ──
  const [autoSaving, setAutoSaving] = useState(false);
  const [autoSaved, setAutoSaved] = useState(false);
  // Prevent saving on first render (before data is loaded from server)
  const isInitialized = useRef(false);
  // Timer del debounce del autoguardado, para poder cancelarlo desde guardar() manual.
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Evita que el autoguardado y el guardado manual corran en paralelo contra el
  // mismo PATCH (deleteMany + create de líneas) — la causa de líneas duplicadas.
  const savingLockRef = useRef(false);

  // Disponibilidad de inventario para la fecha del evento
  const [dispMap, setDispMap] = useState<Record<string, { disponible: number; comprometido: number; total: number; eventos: Array<{ ref: string; nombre: string; estado: string }> }>>({});
  const [loadingDisp, setLoadingDisp] = useState(false);

  // Recarga los catálogos (equipos, productos, paquetes, accesorios) desde el servidor.
  // Se llama al montar y cada vez que la pestaña recupera el foco, para reflejar
  // altas/cambios hechos en el módulo de inventario sin recargar la página.
  const recargarCatalogos = useCallback(() => {
    fetch("/api/equipos", { cache: "no-store" }).then(r => r.json()).then(d => setEquipos(d.equipos ?? [])).catch(() => {});
    fetch("/api/productos/publico", { cache: "no-store" }).then(r => r.json()).then(d => setProductosCatalogo(d.productos ?? [])).catch(() => {});
    fetch("/api/paquetes/publico", { cache: "no-store" }).then(r => r.json()).then(d => setPaquetesCatalogo(d.paquetes ?? [])).catch(() => {});
    fetch("/api/accesorios", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(d => { if (d) setAccesoriosCatalogo(d.accesorios ?? []); }).catch(() => {});
  }, []);

  // Refresca catálogos al volver a la pestaña (visibilitychange) o recuperar el foco.
  // Como mucho una vez por minuto: focus y visibilitychange llegan juntos, y cambiar
  // de ventana varias veces seguidas re-descargaba todo el inventario cada vez.
  const ultimaRecargaRef = useRef(Date.now());
  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - ultimaRecargaRef.current < 60_000) return;
      ultimaRecargaRef.current = Date.now();
      recargarCatalogos();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [recargarCatalogos]);

  // Cargar datos (modo nuevo O modo edición)
  useEffect(() => {
    fetch("/api/productos/publico", { cache: "no-store" }).then(r => r.json()).then(d => setProductosCatalogo(d.productos ?? [])).catch(() => {});
    fetch("/api/paquetes/publico", { cache: "no-store" }).then(r => r.json()).then(d => setPaquetesCatalogo(d.paquetes ?? [])).catch(() => {});
    fetch("/api/accesorios", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(d => { if (d) setAccesoriosCatalogo(d.accesorios ?? []); }).catch(() => {});
    fetch("/api/catalogo").then(r => r.json()).then(d => setAdicionalesCatalogo((d.adicionales ?? []).map((a: { id: string; nombre: string; composicion: string | null }) => {
      let comp: { tipo: string; referenciaId: string; cantidad: number; obligatorio: boolean }[] = [];
      try { const v = JSON.parse(a.composicion || "[]"); if (Array.isArray(v)) comp = v.map(x => ({ tipo: String(x.tipo), referenciaId: String(x.referenciaId), cantidad: Number(x.cantidad) || 1, obligatorio: x.obligatorio !== false })); } catch {}
      return { id: a.id, nombre: a.nombre, composicion: comp };
    }))).catch(() => {});
    Promise.all([
      fetch("/api/equipos", { cache: "no-store" }).then(r => r.json()),
      fetch("/api/roles-tecnicos").then(r => r.json()),
      clienteId ? fetch(`/api/clientes/${clienteId}`).then(r => r.json()) : Promise.resolve(null),
      tratoId ? fetch(`/api/tratos/${tratoId}`).then(r => r.json()) : Promise.resolve(null),
      editId ? fetch(`/api/cotizaciones/${editId}`).then(r => r.json()) : Promise.resolve(null),
      clienteId ? fetch(`/api/clientes/${clienteId}/precios-equipos`).then(r => r.json()) : Promise.resolve(null),
      fetch("/api/proveedores").then(r => r.json()),
      fetch("/api/admin/config").then(r => r.json()),
    ]).then(([eq, rol, cl, tr, editData, preciosData, provData, configData]) => {
      const eqs: Equipo[] = eq.equipos ?? [];
      setEquipos(eqs);
      setRoles(rol.roles ?? []);
      setProveedores(provData?.proveedores ?? []);
      // Cargar configuración de descuentos
      if (configData?.entries) {
        const cfg = configData.entries as Array<{key: string; value: string}>;
        const get = (k: string, def: number) => {
          const found = cfg.find((c: {key: string; value: string}) => c.key === k);
          return found ? parseFloat(found.value) || def : def;
        };
        const getStr = (k: string, def: string) => cfg.find((c: {key: string; value: string}) => c.key === k)?.value ?? def;
        setCfgUmbralVolumen(get("descuentos.umbralVolumen", 30000));
        setCfgPctVolumen(get("descuentos.pctVolumen", 10));
        setCfgPctB2b(get("descuentos.pctB2b", 10));
        setCfgPctAnticipado(get("descuentos.pctPagoAnticipado", 5));
        setCfgMaxManual(get("descuentos.maxManual", 30));
        setCfgTextoAnticipado(getStr("descuentos.textoPagoAnticipado", "Si realizas el pago total del servicio antes de la fecha límite, aplicamos un descuento adicional del {pct}% sobre equipos Mainstage."));
      }

      // Cargar precios especiales del cliente
      if (preciosData?.precios) {
        const mapa: Record<string, number> = {};
        const mapaOrig: Record<string, number | null> = {};
        for (const [eqId, v] of Object.entries(preciosData.precios as Record<string, { precio: number; precioOriginal: number | null }>)) {
          mapa[eqId] = v.precio;
          mapaOrig[eqId] = v.precioOriginal ?? null;
        }
        setPreciosCliente(mapa);
        setPreciosClienteOriginal(mapaOrig);
      }

      // Modo edición: cargar cotización existente
      if (editData?.cotizacion) {
        const cot = editData.cotizacion;
        setResolvedTratoId(cot.tratoId);
        setResolvedClienteId(cot.clienteId);
        // Cargar precios del cliente en modo edición (si no vinieron por clienteId param)
        if (!preciosData && cot.clienteId) {
          fetch(`/api/clientes/${cot.clienteId}/precios-equipos`).then(r => r.json()).then(pd => {
            if (pd?.precios) {
              const mapa: Record<string, number> = {};
              const mapaOrig: Record<string, number | null> = {};
              for (const [eqId, v] of Object.entries(pd.precios as Record<string, { precio: number; precioOriginal: number | null }>)) {
                mapa[eqId] = v.precio;
                mapaOrig[eqId] = v.precioOriginal ?? null;
              }
              setPreciosCliente(mapa);
              setPreciosClienteOriginal(mapaOrig);
            }
          });
        }
        setClienteNombre(cot.cliente?.nombre + (cot.cliente?.empresa ? ` · ${cot.cliente.empresa}` : ""));
        // Bloquear los useEffects de auto-descuento ANTES de setear tipoCliente,
        // para que no sobreescriban el estado guardado en la cotización.
        setB2bManualToggle(true);
        setVolumenManualToggle(true);
        setTipoCliente(cot.cliente?.tipoCliente ?? "POR_DESCUBRIR");
        setEvento({
          nombreEvento: cot.nombreEvento ?? "",
          tipoEvento: cot.tipoEvento ?? "MUSICAL",
          tipoServicio: cot.tipoServicio ?? "",
          fechaEvento: cot.fechaEvento ? cot.fechaEvento.split("T")[0] : "",
          lugarEvento: cot.lugarEvento ?? "",
          venueId: cot.venueId ?? null,
          horaInicioEvento: cot.horaInicioEvento ?? "",
          horaFinEvento: cot.horaFinEvento ?? "",
          horasOperacion: String(cot.horasOperacion ?? 8),
          diasEquipo: String(cot.diasEquipo ?? 1),
          diasOperacion: String(cot.diasOperacion ?? 1),
        });
        setObservaciones(cot.observaciones ?? "");
        setIncluirChofer(cot.incluirChofer ?? false);
        setAplicaIva(cot.aplicaIva ?? false);
        // Cargar descuentos exactamente como estaban guardados
        setB2bActivo((cot.descuentoB2bPct ?? 0) > 0);
        setVolumenActivo((cot.descuentoVolumenPct ?? 0) > 0);
        // Usar los porcentajes EXACTOS de la cotización guardada, no los del server config.
        // El config del servidor es sólo para cotizaciones NUEVAS.
        if ((cot.descuentoB2bPct ?? 0) > 0) setCfgPctB2b(Math.round((cot.descuentoB2bPct ?? 0) * 100));
        if ((cot.descuentoVolumenPct ?? 0) > 0) setCfgPctVolumen(Math.round((cot.descuentoVolumenPct ?? 0) * 100));

        // Descuento manual (nuevo): viene de descuentoFamilyFriendsPct (%) o descuentoFijoMonto ($) con descuentoManualEsMonto
        const esManualMonto = cot.descuentoManualEsMonto ?? false;
        const montoFijo = cot.descuentoFijoMonto ?? 0;
        const pctFF = cot.descuentoFamilyFriendsPct ?? 0;
        const pctEsp = cot.descuentoEspecialPct ?? 0;
        let manualCargado = false;
        if (esManualMonto && montoFijo > 0) {
          setManualActivo(true); setManualEsMonto(true); setManualValor(String(montoFijo));
          setManualRazon(cot.descuentoManualRazon ?? "");
          manualCargado = true;
        } else if (!esManualMonto && pctFF > 0) {
          setManualActivo(true); setManualEsMonto(false); setManualValor(String(Math.round(pctFF * 100)));
          setManualRazon(cot.descuentoManualRazon ?? "");
          manualCargado = true;
        } else if (!esManualMonto && pctEsp > 0) {
          // Retrocompat: cotizaciones legacy tenían el descuento especial en descuentoEspecialPct
          setManualActivo(true); setManualEsMonto(false); setManualValor(String(Math.round(pctEsp * 100)));
          setManualRazon(cot.descuentoEspecialNota ?? "");
          manualCargado = true;
        }
        // Patrocinio
        if (cot.naturaleza === "PATROCINIO" && MODALIDADES_PATROCINIO.includes(cot.patrocinioModalidad)) {
          setPatroModalidad(cot.patrocinioModalidad as ModalidadPatrocinio);
          setPatroContra(cot.patrocinioContraprestacion ?? "");
          setPatroValorRecibido(cot.patrocinioValorRecibido ? String(cot.patrocinioValorRecibido) : "");
        }
        // Pago anticipado
        if (cot.pagoAnticipadoActivo) {
          setPagoAnticipadoActivo(true);
          setPagoAnticipadoFecha(cot.pagoAnticipadoFecha ?? "");
          setPagoAnticipadoTexto(cot.pagoAnticipadoTexto ?? "");
        }
        // Comisión interna — leer de gastosProduccion* o de las líneas OTRO con descripción 'Gastos de Producción'
        if (cot.gastosProduccionActivo) {
          setGastosActivo(true);
          setGastosEsMonto(cot.gastosProduccionEsMonto ?? false);
          if (cot.gastosProduccionEsMonto && cot.gastosProduccionMonto > 0) {
            setGastosValor(String(cot.gastosProduccionMonto));
          } else if (!cot.gastosProduccionEsMonto && cot.gastosProduccionPct > 0) {
            setGastosValor(String(Math.round(cot.gastosProduccionPct * 100)));
          }
        }
        // Retrocompat: preservar descuentos legacy sin control de UI
        if ((cot.descuentoMultidiaPct ?? 0) > 0) setDMultidiaPreservado(cot.descuentoMultidiaPct);
        if (!manualCargado && (cot.descuentoEspecialPct ?? 0) > 0) { setDEspecialPreservado(cot.descuentoEspecialPct); setDEspecialNotaPreservada(cot.descuentoEspecialNota ?? null); }
        if ((cot.descuentoPatrocinioPct ?? 0) > 0) { setDPatrocinioPreservado(cot.descuentoPatrocinioPct); setDPatrocinioNotaPreservada(cot.descuentoPatrocinioNota ?? null); }
        // Si hay descuento fijo legacy (sin manualEsMonto flag) → preservar
        if (!esManualMonto && montoFijo > 0 && pctFF === 0) setDFijoPreservado(montoFijo);
        if (cot.notasSecciones) {
          try { setNotasSecciones(JSON.parse(cot.notasSecciones)); } catch { /* ignore */ }
        }
        // Reconstruir líneas
        const lineas = cot.lineas ?? [];
        setLineasEquipo(lineas.filter((l: {tipo:string}) => l.tipo === "EQUIPO_PROPIO").map((l: {id:string;equipoId:string;descripcion:string;marca:string|null;modelo:string|null;cantidad:number;dias:number;precioUnitario:number;subtotal:number;notas:string|null}) => ({
          id: uid(), equipoId: l.equipoId ?? "", descripcion: l.descripcion,
          marca: l.marca ?? "",
          modelo: l.modelo ?? "",
          cantidad: l.cantidad, dias: l.dias,
          precioUnitario: l.precioUnitario, subtotal: l.subtotal,
          categoria: l.notas?.startsWith("cat:") ? (l.notas.split("|")[0].slice(4)) : "",
          notas: extractUserNote(l.notas),
        })));
        // Paquetes: reconstruir concepto + componentes desde notasInternas
        const paqueteLineas = lineas.filter((l: {tipo:string}) => l.tipo === "PAQUETE") as Array<{descripcion:string;cantidad:number;dias:number;precioUnitario:number;subtotal:number;notas:string|null;notasInternas:string|null}>;
        setLineasPaquete(paqueteLineas.map((l) => {
          let componentes: { equipoId: string; cantidad: number }[] = [];
          let productoId = "";
          try {
            const meta = JSON.parse(l.notasInternas ?? "{}");
            componentes = Array.isArray(meta.componentes) ? meta.componentes : [];
            productoId = meta.paqueteId ?? "";
          } catch { /* ignore */ }
          return {
            id: uid(), productoId, nombre: l.descripcion,
            cantidad: l.cantidad, dias: l.dias, precioUnitario: l.precioUnitario, subtotal: l.subtotal,
            componentes, categoria: l.notas?.startsWith("cat:") ? l.notas.slice(4) : "",
          };
        }));
        setPaquetesAgregados(paqueteLineas.map((l) => {
          try { return (JSON.parse(l.notasInternas ?? "{}").paqueteId as string) ?? ""; } catch { return ""; }
        }).filter(Boolean));
        setLineasExterno(lineas.filter((l: {tipo:string}) => l.tipo === "EQUIPO_EXTERNO").map((l: {equipoId:string;descripcion:string;marca:string|null;modelo:string|null;cantidad:number;dias:number;precioUnitario:number;costoUnitario:number;subtotal:number;proveedorId:string|null;notas:string|null}) => ({
          id: uid(), equipoId: l.equipoId ?? "", descripcion: l.descripcion,
          marca: l.marca ?? "", modelo: l.modelo ?? "", cantidad: l.cantidad, dias: l.dias,
          precioUnitario: l.precioUnitario, costoProveedor: l.costoUnitario ?? 0,
          subtotal: l.subtotal, costoTotal: (l.costoUnitario ?? 0) * l.cantidad * l.dias,
          proveedorId: l.proveedorId ?? null,
          categoria: l.notas?.startsWith("cat:") ? l.notas.split("|")[0].slice(4) : "",
        })));
        setLineasOp(lineas.filter((l: {tipo:string;notas?:string|null}) => l.tipo === "OPERACION_TECNICA" && l.notas !== "from:jornada" && l.notas !== "zona:bonus").map((l: {id:string;rolTecnicoId:string|null;descripcion:string;nivel:string|null;jornada:string|null;cantidad:number;dias:number;precioUnitario:number;subtotal:number}) => ({
          id: uid(), rolTecnicoId: l.rolTecnicoId ?? "",
          descripcion: l.descripcion, nivel: l.nivel ?? "AA", jornada: l.jornada ?? "CORTA",
          cantidad: l.cantidad, dias: l.dias, precioUnitario: l.precioUnitario, subtotal: l.subtotal,
        })));
        setLineasDJ(lineas.filter((l: {tipo:string}) => l.tipo === "DJ").map((l: {nivel:string|null;cantidad:number;precioUnitario:number;subtotal:number}) => ({
          id: uid(), nivel: l.nivel ?? "AA", horas: l.cantidad,
          tarifa: l.precioUnitario, subtotal: l.subtotal,
        })));
        setLineasLog(lineas.filter((l: {tipo:string}) => ["TRANSPORTE","COMIDA","HOSPEDAJE"].includes(l.tipo)).map((l: {tipo:string;descripcion:string;cantidad:number;dias:number;precioUnitario:number;subtotal:number}) => ({
          id: uid(), tipo: l.tipo as "COMIDA"|"TRANSPORTE"|"HOSPEDAJE",
          concepto: l.descripcion, precioUnitario: l.precioUnitario,
          cantidad: l.cantidad, dias: l.dias, subtotal: l.subtotal,
        })));
        // Excluir la línea auto-generada de "Gastos de Producción": ya se restaura
        // desde los campos gastosProduccion* (comisión interna). Si se cargara aquí
        // como adicional, se duplicaría en cada guardado e inflaría la base del %.
        setLineasOcasional(lineas.filter((l: {tipo:string;descripcion:string}) => l.tipo === "OTRO" && l.descripcion !== "Gastos de Producción").map((l: {descripcion:string;cantidad:number;dias:number;precioUnitario:number;subtotal:number}) => ({
          id: uid(), descripcion: l.descripcion,
          cantidad: l.cantidad, dias: l.dias, precioUnitario: l.precioUnitario, subtotal: l.subtotal,
        })));
        if (cot.jornadasPlan) {
          try {
            const jp: Jornada[] = JSON.parse(cot.jornadasPlan);
            setJornadasPlan(jp.map(j => ({ ...j, id: j.id || uid(), slots: j.slots.map(s => ({ ...s, id: s.id || uid() })) })));
          } catch { /* ignore */ }
        }
        if (cot.zonaEvento) setZonaEvento(cot.zonaEvento as "LOCAL"|"BAJIO"|"NACIONAL");
        if (cot.numTecnicosZona) setNumTecnicosZona(cot.numTecnicosZona);
        if (cot.personasViaticos != null) setPersonasViaticosManual(String(cot.personasViaticos));
        if (cot.comidasPorDia) setComidasPorDia(String(cot.comidasPorDia));
        if (cot.paqueteId) setPaqueteBaseId(cot.paqueteId);
        if (cot.sustituciones) {
          try { const s = JSON.parse(cot.sustituciones); if (Array.isArray(s)) setSustituciones(s); } catch { /* ignore */ }
        }
        // Heredar la selección del descubrimiento del trato. Si la cotización es
        // el panel de sugerencias, donde el vendedor los agrega manualmente
        // (checklist consciente).
        if (cot.trato?.equiposInteres) {
          try {
            const ei = JSON.parse(cot.trato.equiposInteres);
            setEquiposInteres({ categorias: ei.categorias ?? [], equipos: ei.equipos ?? [], cantidades: ei.cantidades ?? {}, extras: ei.extras ?? [], productos: ei.productos ?? [], paquetes: ei.paquetes ?? [] });
          } catch { /* noop */ }
        }
        // Mark as initialized so auto-save can start on next change
        setTimeout(() => { isInitialized.current = true; }, 500);
        return;
      }

      if (cl?.cliente) {
        setTipoCliente(cl.cliente.tipoCliente);
        setClienteNombre(cl.cliente.nombre + (cl.cliente.empresa ? ` · ${cl.cliente.empresa}` : ""));
      }
      // Pre-llenar desde el trato
      if (tr?.trato) {
        const t = tr.trato;
        setEvento(prev => ({
          ...prev,
          nombreEvento: t.nombreEvento || prev.nombreEvento,
          tipoEvento: t.tipoEvento || prev.tipoEvento,
          tipoServicio: t.tipoServicio || prev.tipoServicio,
          fechaEvento: t.fechaEventoEstimada ? t.fechaEventoEstimada.split("T")[0] : prev.fechaEvento,
          lugarEvento: t.lugarEstimado || prev.lugarEvento,
          venueId: t.venueId ?? prev.venueId,
          horaInicioEvento: t.horaInicioEvento || prev.horaInicioEvento,
          horaFinEvento: t.horaFinEvento || prev.horaFinEvento,
          diasEquipo: t.diasServicio ? String(t.diasServicio) : prev.diasEquipo,
          diasOperacion: t.diasServicio ? String(t.diasServicio) : prev.diasOperacion,
        }));
        if (t.notas) setTratoNotas(t.notas);
        if (t.archivos?.length) setTratoArchivos(t.archivos);
        // Servicio de varios días: sembrar una jornada de OPERACIÓN por cada fecha del
        // evento para que el vendedor solo asigne técnicos por día. Solo si aún no hay plan.
        const diasDelEvento = diasEvento(t.fechaEventoEstimada, t.fechasEvento);
        if (diasDelEvento.length > 1) {
          setJornadasPlan(prev => prev.length > 0
            ? prev
            : diasDelEvento.map(f => ({ id: uid(), fecha: f, tipo: "OPERACION", slots: [] })));
        }
        // Auto-activate descuento manual si trato es Family & Friends
        if (t.familyAndFriends) {
          setManualActivo(true);
          setManualEsMonto(false);
          setManualValor("10");
          setManualRazon("Family & Friends");
        }
        if (t.asistentesEstimados) setAsistentesEstimados(t.asistentesEstimados);
        if (t.formEstado) setTratoFormEstado(t.formEstado);
        if (t.equiposInteres) { try { const ei = JSON.parse(t.equiposInteres); setEquiposInteres({ categorias: ei.categorias ?? [], equipos: ei.equipos ?? [], cantidades: ei.cantidades ?? {}, extras: ei.extras ?? [], productos: ei.productos ?? [], paquetes: ei.paquetes ?? [] }); } catch { /* noop */ } }
        if (t.adicionalesSeleccionados) { try { const a = JSON.parse(t.adicionalesSeleccionados); if (Array.isArray(a)) setAdicionalesInteres(a.map(String)); } catch { /* noop */ } }
      }
    });
  }, [clienteId, tratoId]);

  // La selección del descubrimiento NO se vuelca automáticamente a las líneas de
  // la cotización. Se muestra en el panel de sugerencias como checklist, y el
  // vendedor decide conscientemente qué agregar con los botones "+ Agregar".

  // Auto-activación B2B desactivada intencionalmente:
  // El vendedor decide manualmente si aplica descuento B2B para cada cotización.

  // Personas que van al evento según los puestos cotizados. Misma regla que usa el
  // proyecto con los técnicos ya asignados (src/lib/viaticos.ts).
  const personasCalculadas = useMemo(
    () => personasDeCotizacion({ lineasOperacion: lineasOp, djs: lineasDJ.length, jornadas: jornadasPlan }),
    [lineasOp, lineasDJ, jornadasPlan],
  );
  const personasViaticos = personasViaticosManual !== ""
    ? Math.max(0, parseInt(personasViaticosManual) || 0)
    : personasCalculadas;
  const diasComidas = Math.max(1, ...lineasLog.filter(l => l.tipo === "COMIDA").map(l => l.dias));

  // La cantidad de comidas nunca se captura: son las personas por los servicios del día.
  // El cuadro manda, así que también corrige las líneas de comida ya agregadas.
  useEffect(() => {
    const raciones = personasViaticos * (parseInt(comidasPorDia) || 1);
    if (raciones <= 0) return;
    setLogCant(p => ({ ...p, COMIDA: String(raciones) }));
    setLineasLog(prev => prev.map(l => l.tipo !== "COMIDA" || l.cantidad === raciones
      ? l
      : { ...l, cantidad: raciones, subtotal: l.precioUnitario * raciones * l.dias }));
  }, [personasViaticos, comidasPorDia]);

  // Cargar disponibilidad cuando cambia la fecha del evento
  useEffect(() => {
    const fecha = evento.fechaEvento;
    if (!fecha) { setDispMap({}); return; }
    setLoadingDisp(true);
    const params = new URLSearchParams({ fecha });
    if (editId) params.set("excludeCotizacionId", editId);
    fetch(`/api/equipos/disponibilidad?${params}`)
      .then(r => r.json())
      .then(d => { setDispMap(d.disponibilidad ?? {}); })
      .catch(() => {})
      .finally(() => setLoadingDisp(false));
  }, [evento.fechaEvento, editId]);

  // Lo que esta cotización ya aparta del inventario: líneas sueltas más los
  // componentes de cada paquete. Un renglón con déficit resuelto solo consume
  // su parte propia; el resto se renta.
  const usoEnCotizacion = useMemo(() => {
    const uso: Record<string, number> = {};
    for (const l of lineasEquipo) {
      const propias = l.deficit ? l.deficit.cantidadPropia : l.cantidad;
      uso[l.equipoId] = (uso[l.equipoId] ?? 0) + propias;
    }
    for (const p of lineasPaquete) {
      for (const c of p.componentes) {
        if (!c.equipoId) continue;
        uso[c.equipoId] = (uso[c.equipoId] ?? 0) + Math.round(c.cantidad * p.cantidad);
      }
    }
    return uso;
  }, [lineasEquipo, lineasPaquete]);

  // El servidor no ve el borrador que estás armando, así que lo descontamos aquí.
  const dispEfectiva = useMemo(() => {
    const out: typeof dispMap = {};
    for (const [id, d] of Object.entries(dispMap)) {
      const uso = usoEnCotizacion[id] ?? 0;
      out[id] = {
        ...d,
        comprometido: d.comprometido + uso,
        disponible: Math.max(0, d.disponible - uso),
      };
    }
    return out;
  }, [dispMap, usoEnCotizacion]);

  // Cargar proveedores cuando hay déficit detectado
  useEffect(() => {
    if (!deficitInfo) { setDeficitProveedores([]); return; }
    fetch(`/api/equipos/${deficitInfo.equipoId}/proveedores`)
      .then(r => r.json())
      .then(d => setDeficitProveedores(d.proveedores?.map((pp: { precio: number; proveedor: { id: string; nombre: string; empresa: string | null; prioridad: number } }) => ({ precio: pp.precio, proveedor: pp.proveedor })) ?? []))
      .catch(() => {});
  }, [deficitInfo]);

  // Equipos propios agrupados por categoría
  const equiposPorCategoria = useMemo(
    () => agruparEquiposPorCategoria(equipos.filter(e => e.tipo === "PROPIO")),
    [equipos]
  );

  // Productos armados agrupados por categoría (string) para el selector en cascada.
  const productosPorCategoria = useMemo<[string, CascadeItem[]][]>(() => {
    const ORDEN_CAT = ["AUDIO", "ILUMINACION", "VIDEO", "DJ", "ESTRUCTURA", "OTRO"];
    const map = new Map<string, CascadeItem[]>();
    for (const p of productosCatalogo) {
      const cat = p.categoria || "Sin categoría";
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat)!.push({
        id: p.id, nombre: p.nombre, sub: null,
        precio: p.precioFinal, imagenUrl: p.imagenUrl,
      });
    }
    return Array.from(map.entries()).sort((a, b) => {
      const ia = ORDEN_CAT.indexOf(a[0]); const ib = ORDEN_CAT.indexOf(b[0]);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a[0].localeCompare(b[0]);
    });
  }, [productosCatalogo]);

  // Paquetes comerciales agrupados por tipo de evento para el selector en cascada.
  const paquetesPorTipo = useMemo<[string, CascadeItem[]][]>(() => {
    const LABEL: Record<string, string> = { MUSICAL: "Musical", SOCIAL: "Social", EMPRESARIAL: "Empresarial", OTRO: "Otros eventos" };
    const ORDEN = ["MUSICAL", "SOCIAL", "EMPRESARIAL", "OTRO"];
    const map = new Map<string, CascadeItem[]>();
    for (const paq of paquetesCatalogo) {
      // Precio estimado por 1 paquete: suma de equipos/productos + conceptos.
      let precio = 0;
      for (const it of paq.items) {
        const cant = it.cantidad || 1;
        if (it.tipo === "PRODUCTO" && it.producto) precio += (it.producto.precioFinal || 0) * cant;
        else if (it.equipo) precio += (it.equipo.precioRenta || 0) * cant;
      }
      for (const c of paq.conceptos) precio += (c.precioUnitario || 0) * (c.cantidad || 1) * (c.dias || 1);
      const key = LABEL[paq.tipoEvento] ?? paq.tipoEvento;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push({
        id: paq.id, nombre: paq.nombre,
        sub: paq.rangoPersonas ? `${paq.rangoPersonas} pers.` : (paq.resumen ?? null),
        precio: precio || null,
        imagenUrl: paq.imagenes[0]?.url ?? null,
      });
    }
    return Array.from(map.entries()).sort((a, b) => {
      const ka = ORDEN.indexOf(paquetesCatalogo.find(p => (LABEL[p.tipoEvento] ?? p.tipoEvento) === a[0])?.tipoEvento ?? "");
      const kb = ORDEN.indexOf(paquetesCatalogo.find(p => (LABEL[p.tipoEvento] ?? p.tipoEvento) === b[0])?.tipoEvento ?? "");
      return (ka < 0 ? 99 : ka) - (kb < 0 ? 99 : kb);
    });
  }, [paquetesCatalogo]);

  // Equipo que no es nuestro: subrenta. Se cotiza igual (línea EQUIPO_EXTERNO con
  // costo y proveedor), pero se elige de dos listas distintas — terceros y premium.
  const equiposExternos = useMemo(() => equipos.filter(e => esEquipoDeTercero(e.tipo)), [equipos]);

  const equiposExternosPorCategoria = useMemo(
    () => agruparEquiposPorCategoria(equipos.filter(e => e.tipo === "EXTERNO")),
    [equipos]
  );
  const equiposPremiumPorCategoria = useMemo(
    () => agruparEquiposPorCategoria(equipos.filter(e => e.tipo === "PREMIUM")),
    [equipos]
  );
  const [listaTercero, setListaTercero] = useState<"externos" | "premium">("externos");

  // Categorías únicas derivadas del catálogo cargado
  const categoriasList = useMemo(() => {
    const map = new Map<string, { id: string; nombre: string; disciplina: string | null }>();
    for (const eq of equipos) {
      if (!map.has(eq.categoria.id)) map.set(eq.categoria.id, { id: eq.categoria.id, nombre: eq.categoria.nombre, disciplina: eq.categoria.disciplina ?? null });
    }
    return Array.from(map.values()).sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [equipos]);

  // Roles técnicos sugeridos según la disciplina del equipo seleccionado en la cotización.
  // Reúne las disciplinas de: equipos ya agregados (propios/terceros), categorías de
  // interés del descubrimiento y equipos específicos elegidos. Con ellas lista los roles
  // vigentes de esas disciplinas (sin cantidades) para orientar el plan de jornadas.
  const rangoRol = (n: string) => { const s = n.toLowerCase(); return s.includes("ingenier") ? 0 : s.includes("operador") ? 1 : (s.includes("técnico") || s.includes("tecnico")) ? 2 : 1.5; };
  const rolesSugeridos = useMemo(() => {
    const discPorCat = new Map<string, string | null>();
    for (const c of categoriasList) discPorCat.set(c.id, c.disciplina);
    const discPorEquipo = new Map<string, string | null>();
    for (const e of equipos) discPorEquipo.set(e.id, e.categoria.disciplina ?? null);

    const discs = new Set<string>();
    for (const l of lineasEquipo) { const d = discPorEquipo.get(l.equipoId); if (d) discs.add(d); }
    for (const l of lineasExterno) { const d = discPorEquipo.get(l.equipoId); if (d) discs.add(d); }
    for (const catId of equiposInteres.categorias) { const d = discPorCat.get(catId); if (d) discs.add(d); }
    for (const eqId of equiposInteres.equipos) { const d = discPorEquipo.get(eqId); if (d) discs.add(d); }

    if (discs.size === 0) return [] as RolTecnico[];
    return roles
      .filter(r => r.disciplina && discs.has(r.disciplina) && r.nombre !== "DJ")
      .sort((a, b) =>
        (a.disciplina ?? "").localeCompare(b.disciplina ?? "") ||
        rangoRol(a.nombre) - rangoRol(b.nombre) ||
        a.nombre.localeCompare(b.nombre)
      );
  }, [roles, equipos, categoriasList, lineasEquipo, lineasExterno, equiposInteres.categorias, equiposInteres.equipos]);

  // ── Agregar equipo ──
  async function agregarEquipo() {
    const eq = equipos.find(e => e.id === selEq);
    if (!eq) return;
    const cant = parseFloat(selEqCant) || 1;
    const dias = parseInt(selEqDias) || 1;
    const precio = preciosCliente[eq.id] ?? eq.precioRenta;

    // Verificar disponibilidad si hay fecha seleccionada
    if (evento.fechaEvento && dispMap[eq.id] !== undefined) {
      const disp = dispMap[eq.id];
      // Sumar lo que ya está en la cotización actual para ese equipo
      const yaEnCot = usoEnCotizacion[eq.id] ?? 0;
      const totalPedido = yaEnCot + cant;
      if (totalPedido > disp.total) {
        const confirmar = await confirm({
          message: `⚠ Stock insuficiente para "${eq.descripcion}"\n\nDisponible para ${evento.fechaEvento}: ${disp.disponible} de ${disp.total} unidad(es)\n` +
            (disp.comprometido > 0 ? `Comprometido en ${disp.eventos.length} evento(s): ${disp.eventos.map(e => e.ref).join(", ")}\n\n` : "\n") +
            `Estás intentando agregar ${cant} unidad(es) (total en esta cotización: ${totalPedido}).\n\n¿Deseas agregarlo de todas formas?`,
          danger: false,
          confirmText: "Agregar de todas formas",
        });
        if (!confirmar) return;
      }
    }

    setLineasEquipo(prev => [...prev, {
      id: uid(), equipoId: eq.id, descripcion: eq.descripcion,
      marca: eq.marca ?? "",
      modelo: eq.modelo ?? "",
      cantidad: cant, dias, precioUnitario: precio,
      subtotal: precio * cant * dias,
      categoria: eq.categoria.nombre,
      notas: "",
    }]);
    // Déficit check para equipos PROPIOS
    const disponible = dispEfectiva[eq.id]?.disponible ?? eq.cantidadTotal;
    if (cant > disponible) {
      const deficit = cant - disponible;
      const lineaId = uid(); // track which line has the deficit
      setDeficitInfo({ equipoId: eq.id, lineaId, stockPropio: disponible, deficit });
    }
    setSelEq(""); setSelEqCant("1"); setSelEqDias(evento.diasEquipo);
  }

  // ── Sugerencias de equipo (derivadas del descubrimiento) ──
  function agregarEquipoDescubrimiento(eq: Equipo, cantidad?: number) {
    if (lineasEquipo.some(l => l.equipoId === eq.id)) return;
    const precio = preciosCliente[eq.id] ?? eq.precioRenta;
    const dias = parseInt(evento.diasEquipo) || 1;
    const cant = cantidad && cantidad > 0 ? cantidad : 1;
    setLineasEquipo(prev => [...prev, {
      id: uid(), equipoId: eq.id, descripcion: eq.descripcion,
      marca: eq.marca ?? "",
      modelo: eq.modelo ?? "",
      cantidad: cant, dias,
      precioUnitario: precio,
      subtotal: precio * cant * dias,
      categoria: eq.categoria.nombre,
      notas: "",
    }]);
  }

  function agregarTodasSugerencias() {
    equiposInteres.equipos.forEach(id => {
      const eq = equipos.find(e => e.id === id);
      if (eq && !lineasEquipo.some(l => l.equipoId === eq.id)) {
        agregarEquipoDescubrimiento(eq, equiposInteres.cantidades[eq.id]);
      }
    });
  }

  // Agrega un paquete como UN concepto (línea PAQUETE), no expandido en equipos sueltos.
  // Sus componentes se conservan para contar disponibilidad y heredar al proyecto.
  function agregarLineaPaquete(prod: typeof productosCatalogo[number], cant: number, dias: number) {
    const componentes = prod.items
      .filter(it => it.equipo)
      .map(it => ({ equipoId: it.equipo.id, cantidad: it.cantidad }));
    setLineasPaquete(prev => {
      const idx = prev.findIndex(l => l.productoId === prod.id);
      if (idx >= 0) {
        const l = prev[idx];
        const nuevaCant = l.cantidad + cant;
        const next = [...prev];
        next[idx] = { ...l, cantidad: nuevaCant, subtotal: l.precioUnitario * nuevaCant * l.dias };
        return next;
      }
      return [...prev, {
        id: uid(), productoId: prod.id, nombre: prod.nombre,
        cantidad: cant, dias, precioUnitario: prod.precioFinal,
        subtotal: prod.precioFinal * cant * dias,
        componentes, categoria: prod.categoria ?? "",
      }];
    });
  }

  // Paquete del descubrimiento → se agrega tal cual como concepto/paquete.
  function agregarPaqueteDescubrimiento(prod: typeof productosCatalogo[number]) {
    if (paquetesAgregados.includes(prod.id)) return;
    const sel = equiposInteres.productos.find(p => p.id === prod.id);
    const paqCant = sel?.cantidad && sel.cantidad > 0 ? sel.cantidad : 1;
    const dias = parseInt(evento.diasEquipo) || 1;
    agregarLineaPaquete(prod, paqCant, dias);
    setPaquetesAgregados(prev => prev.includes(prod.id) ? prev : [...prev, prod.id]);
  }

  // Paquete elegido manualmente desde el catálogo (caja de Equipos propios).
  function agregarPaqueteManual() {
    const prod = productosCatalogo.find(p => p.id === selPaq);
    if (!prod) return;
    const cant = parseInt(selPaqCant) || 1;
    const dias = parseInt(selEqDias) || 1;
    agregarLineaPaquete(prod, cant, dias);
    setPaquetesAgregados(prev => prev.includes(prod.id) ? prev : [...prev, prod.id]);
    setSelPaq(""); setSelPaqCant("1");
  }

  // Paquete comercial elegido manualmente desde el catálogo → se desglosa en líneas.
  function agregarPaqueteComercialManual() {
    const paq = paquetesCatalogo.find(p => p.id === selPaqCom);
    if (!paq) return;
    const cant = parseInt(selPaqComCant) || 1;
    expandirPaquete(paq, cant);
    setSelPaqCom(""); setSelPaqComCant("1");
  }

  function updatePaquete(id: string, field: "cantidad" | "dias" | "precioUnitario", val: number) {
    setLineasPaquete(prev => prev.map(l => {
      if (l.id !== id) return l;
      const u = { ...l, [field]: val };
      u.subtotal = u.precioUnitario * u.cantidad * u.dias;
      return u;
    }));
  }

  function removePaquete(id: string) {
    setLineasPaquete(prev => {
      const l = prev.find(x => x.id === id);
      if (l) setPaquetesAgregados(p => p.filter(pid => pid !== l.productoId));
      return prev.filter(x => x.id !== id);
    });
  }

  // Paquete comercial → se DESGLOSA en líneas individuales de la cotización:
  // equipos → líneas de equipo, productos → líneas de paquete armado,
  // conceptos → operación técnica / logística / ocasional según su tipo.
  function expandirPaquete(paq: PaqueteCat, paqCant: number) {
    if (paquetesExpandidos.includes(paq.id)) return;
    const veces = paqCant > 0 ? paqCant : 1;
    const diasEq = parseInt(evento.diasEquipo) || 1;

    // 1. Equipos individuales
    const nuevasEq: LineaEquipo[] = [];
    const nuevasPaq: LineaPaquete[] = [];
    for (const it of paq.items) {
      const cant = (it.cantidad || 1) * veces;
      if (it.tipo === "PRODUCTO" && it.producto) {
        const prod = it.producto;
        const componentes = prod.items.filter(x => x.equipo).map(x => ({ equipoId: x.equipo.id, cantidad: x.cantidad }));
        nuevasPaq.push({
          id: uid(), productoId: prod.id, nombre: prod.nombre,
          cantidad: cant, dias: diasEq, precioUnitario: prod.precioFinal,
          subtotal: prod.precioFinal * cant * diasEq,
          componentes, categoria: prod.categoria ?? "",
        });
      } else if (it.equipo) {
        const eq = it.equipo;
        const precio = preciosCliente[eq.id] ?? eq.precioRenta;
        nuevasEq.push({
          id: uid(), equipoId: eq.id, descripcion: eq.descripcion,
          marca: eq.marca ?? "", modelo: eq.modelo ?? "",
          cantidad: cant, dias: diasEq, precioUnitario: precio,
          subtotal: precio * cant * diasEq,
          categoria: eq.categoria?.nombre ?? "Equipos", notas: "",
        });
      }
    }
    if (nuevasEq.length) setLineasEquipo(prev => [...prev, ...nuevasEq.filter(n => !prev.some(l => l.equipoId === n.equipoId))]);
    if (nuevasPaq.length) setLineasPaquete(prev => [...prev, ...nuevasPaq.filter(n => !prev.some(l => l.productoId === n.productoId))]);

    // 2. Conceptos operativos
    const nuevasOp: LineaOp[] = [];
    const nuevasLog: LineaLogistica[] = [];
    const nuevasOca: LineaOcasional[] = [];
    for (const c of paq.conceptos) {
      const cant = (c.cantidad || 1) * veces;
      const dias = c.dias || 1;
      const precio = c.precioUnitario || 0;
      if (c.tipo === "OPERACION_TECNICA" && c.rolTecnicoId) {
        nuevasOp.push({
          id: uid(), rolTecnicoId: c.rolTecnicoId,
          descripcion: c.rolTecnico?.nombre ?? c.descripcion,
          nivel: c.nivel ?? "AAA", jornada: c.jornada ?? "CORTA",
          cantidad: cant, dias, precioUnitario: precio, subtotal: precio * cant * dias,
        });
      } else if (c.tipo === "COMIDA" || c.tipo === "TRANSPORTE" || c.tipo === "HOSPEDAJE") {
        nuevasLog.push({
          id: uid(), tipo: c.tipo, concepto: c.descripcion,
          precioUnitario: precio, cantidad: cant, dias, subtotal: precio * cant * dias,
        });
      } else {
        nuevasOca.push({
          id: uid(), descripcion: c.descripcion,
          cantidad: cant, dias, precioUnitario: precio, subtotal: precio * cant * dias,
        });
      }
    }
    if (nuevasOp.length) setLineasOp(prev => [...prev, ...nuevasOp]);
    if (nuevasLog.length) setLineasLog(prev => [...prev, ...nuevasLog]);
    if (nuevasOca.length) setLineasOcasional(prev => [...prev, ...nuevasOca]);

    setPaquetesExpandidos(prev => prev.includes(paq.id) ? prev : [...prev, paq.id]);
    // Opción A: el primer paquete desglosado queda como base para el render en la presentación.
    setPaqueteBaseId(prev => prev || paq.id);
  }

  function expandirPaqueteDescubrimiento(paq: PaqueteCat) {
    const sel = equiposInteres.paquetes.find(p => p.id === paq.id);
    expandirPaquete(paq, sel?.cantidad && sel.cantidad > 0 ? sel.cantidad : 1);
  }

  // Extra del descubrimiento (equipo a mano) → concepto ocasional con precio editable.
  function agregarExtraDescubrimiento(extra: { id: string; nombre: string; categoria?: string; cantidad?: number }) {
    const precio = parseFloat(extrasPrecios[extra.id] ?? "") || 0;
    if (precio <= 0) return;
    const cant = extra.cantidad && extra.cantidad > 0 ? extra.cantidad : 1;
    const dias = parseInt(evento.diasEquipo) || 1;
    const desc = extra.categoria ? `${extra.nombre} (${extra.categoria})` : extra.nombre;
    setLineasOcasional(prev => [...prev, {
      id: uid(), descripcion: desc,
      cantidad: cant, dias, precioUnitario: precio,
      subtotal: precio * cant * dias,
    }]);
    setExtrasAgregados(prev => prev.includes(extra.id) ? prev : [...prev, extra.id]);
  }

  // Adicional del descubrimiento → baja su composición a la cotización. Las líneas
  // obligatorias van siempre; las opcionales solo si el vendedor las marcó. Equipos →
  // líneas de equipo; productos → líneas de paquete. Nunca obliga: es un botón manual.
  // El equipo EXTERNO va a su propia sección: de lo contrario se guardaría como
  // EQUIPO_PROPIO y la cotización perdería el costo del proveedor y a quién pedírselo.
  function agregarAdicionalDescubrimiento(ad: { id: string; nombre: string; composicion: { tipo: string; referenciaId: string; cantidad: number; obligatorio: boolean }[] }) {
    if (adicionalesAgregados.includes(ad.id)) return;
    const dias = parseInt(evento.diasEquipo) || 1;
    const opc = adicionalOpcSel[ad.id] || [];
    const nuevasEq: LineaEquipo[] = [];
    const nuevasExt: LineaExterno[] = [];
    ad.composicion.forEach((c, idx) => {
      if (!c.obligatorio && !opc.includes(idx)) return;
      const veces = c.cantidad > 0 ? c.cantidad : 1;
      if (c.tipo === "producto") {
        const prod = productosCatalogo.find(p => p.id === c.referenciaId);
        if (prod) agregarLineaPaquete(prod, veces, dias);
        return;
      }
      const eq = equipos.find(e => e.id === c.referenciaId);
      if (!eq) return;
      if (esEquipoDeTercero(eq.tipo)) {
        if (lineasExterno.some(l => l.equipoId === eq.id) || nuevasExt.some(n => n.equipoId === eq.id)) return;
        const mejorProveedor = (eq.proveedoresPrecios ?? [])[0] ?? null;
        const costo = mejorProveedor ? mejorProveedor.precio : (eq.costoProveedor ?? 0);
        nuevasExt.push({
          id: uid(), equipoId: eq.id, descripcion: eq.descripcion,
          marca: eq.marca ?? "", modelo: eq.modelo ?? "",
          cantidad: veces, dias,
          precioUnitario: preciosCliente[eq.id] ?? eq.precioRenta,
          costoProveedor: costo,
          subtotal: (preciosCliente[eq.id] ?? eq.precioRenta) * veces * dias,
          costoTotal: costo * veces * dias,
          proveedorId: mejorProveedor ? mejorProveedor.proveedor.id : (eq.proveedorDefaultId ?? null),
          categoria: eq.categoria?.nombre ?? "",
        });
        return;
      }
      if (!lineasEquipo.some(l => l.equipoId === eq.id) && !nuevasEq.some(n => n.equipoId === eq.id)) {
        const precio = preciosCliente[eq.id] ?? eq.precioRenta;
        nuevasEq.push({
          id: uid(), equipoId: eq.id, descripcion: eq.descripcion,
          marca: eq.marca ?? "", modelo: eq.modelo ?? "",
          cantidad: veces, dias, precioUnitario: precio,
          subtotal: precio * veces * dias,
          categoria: eq.categoria?.nombre ?? "Equipos", notas: "",
        });
      }
    });
    if (nuevasEq.length) setLineasEquipo(prev => [...prev, ...nuevasEq.filter(n => !prev.some(l => l.equipoId === n.equipoId))]);
    if (nuevasExt.length) setLineasExterno(prev => [...prev, ...nuevasExt.filter(n => !prev.some(l => l.equipoId === n.equipoId))]);
    setAdicionalesAgregados(prev => prev.includes(ad.id) ? prev : [...prev, ad.id]);
  }

  function agregarSugerenciaTecnico(keyword: string, cantidad: number) {
    const kw = keyword.toLowerCase();
    const rol = roles.find(r => r.nombre.toLowerCase().includes(kw));
    if (!rol) return;
    const dias = parseInt(evento.diasOperacion) || 1;
    const nivel = rol.tipoPago === "POR_JORNADA" ? "AAA" : selRolNivel;
    const tarifa = getRolTarifa(rol, nivel, selRolJornada);
    const yaExiste = lineasOp.some(l => l.rolTecnicoId === rol.id && l.jornada === selRolJornada);
    if (yaExiste) return;
    setLineasOp(prev => [...prev, {
      id: uid(), rolTecnicoId: rol.id, descripcion: rol.nombre,
      nivel, jornada: selRolJornada, cantidad, dias,
      precioUnitario: tarifa, subtotal: tarifa * cantidad * dias,
    }]);
  }

  // Agrega un rol sugerido a operación técnica con cantidad 1 (editable después).
  function agregarRolSugerido(rol: RolTecnico) {
    const dias = parseInt(evento.diasOperacion) || 1;
    const nivel = rol.tipoPago === "POR_JORNADA" ? "AAA" : selRolNivel;
    const tarifa = getRolTarifa(rol, nivel, selRolJornada);
    if (lineasOp.some(l => l.rolTecnicoId === rol.id && l.jornada === selRolJornada)) return;
    setLineasOp(prev => [...prev, {
      id: uid(), rolTecnicoId: rol.id, descripcion: rol.nombre,
      nivel, jornada: selRolJornada, cantidad: 1, dias,
      precioUnitario: tarifa, subtotal: tarifa * dias,
    }]);
  }

  function updateEquipo(id: string, field: keyof LineaEquipo, val: number) {
    setLineasEquipo(prev => prev.map(l => {
      if (l.id !== id) return l;
      const u = { ...l, [field]: val };
      u.subtotal = u.precioUnitario * u.cantidad * u.dias;
      return u;
    }));
  }

  // Sustituye el equipo de una línea por un equivalente, conservando cantidad y días.
  // Registra la sustitución en `sustituciones` para trazabilidad vs el paquete base.
  function swapEquipoLinea(lineId: string, nuevoEquipoId: string) {
    const nuevo = equipos.find(e => e.id === nuevoEquipoId);
    if (!nuevo) return;
    const linea = lineasEquipo.find(l => l.id === lineId);
    const anterior = linea ? equipos.find(e => e.id === linea.equipoId) : null;
    const precioNuevo = preciosCliente[nuevoEquipoId] ?? nuevo.precioRenta;
    setLineasEquipo(prev => prev.map(l => {
      if (l.id !== lineId) return l;
      const u: LineaEquipo = {
        ...l,
        equipoId: nuevo.id,
        descripcion: nuevo.descripcion,
        marca: nuevo.marca ?? "",
        modelo: nuevo.modelo ?? "",
        precioUnitario: precioNuevo,
        categoria: nuevo.categoria?.nombre ?? l.categoria,
      };
      u.subtotal = u.precioUnitario * u.cantidad * u.dias;
      return u;
    }));
    const nombreAnt = anterior ? ([anterior.marca, anterior.modelo].filter(Boolean).join(" ") || anterior.descripcion) : (linea?.descripcion ?? "—");
    const nombreNvo = [nuevo.marca, nuevo.modelo].filter(Boolean).join(" ") || nuevo.descripcion;
    setSustituciones(prev => [
      ...prev,
      { base: nombreAnt, final: nombreNvo, deltaPrecio: precioNuevo - (anterior?.precioRenta ?? 0), fecha: new Date().toISOString() },
    ]);
    setSwapLineaId(null);
  }

  // ── Guardar precio especial del cliente para un equipo ──
  async function guardarPrecioCliente(linea: { id: string; equipoId: string; precioUnitario: number }) {
    const cId = resolvedClienteId || clienteId || manualClienteId;
    if (!cId || !linea.equipoId) {
      toast.error("Selecciona un cliente antes de guardar el precio especial.");
      return;
    }
    setGuardandoPrecio(linea.id);
    // precioOriginal = precio de lista del catálogo (se guarda para comparación futura)
    const precioOriginal = equipos.find(e => e.id === linea.equipoId)?.precioRenta ?? null;
    try {
      const res = await fetch(`/api/clientes/${cId}/precios-equipos`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ equipoId: linea.equipoId, precio: linea.precioUnitario, precioOriginal }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        toast.error(err?.error ? `No se pudo guardar el precio: ${err.error}` : "No se pudo guardar el precio especial. Intenta de nuevo.");
        return;
      }
      setPreciosCliente(prev => ({ ...prev, [linea.equipoId]: linea.precioUnitario }));
      setPreciosClienteOriginal(prev => ({ ...prev, [linea.equipoId]: precioOriginal }));
      toast.success("Precio especial guardado ✓");
    } catch {
      toast.error("No se pudo guardar el precio especial. Revisa tu conexión.");
    } finally {
      setGuardandoPrecio(null);
    }
  }

  // ── Agregar equipo externo (tercero) ──
  function agregarExterno() {
    const eq = equiposExternos.find(e => e.id === selExt);
    if (!eq) return;
    const cant = parseFloat(selExtCant) || 1;
    const dias = parseInt(selExtDias) || 1;
    const costo = eq.costoProveedor ?? 0;
    // Auto-seleccionar proveedor de mayor prioridad si existe
    const mejorProveedor = (eq.proveedoresPrecios ?? [])[0] ?? null;
    setLineasExterno(prev => [...prev, {
      id: uid(), equipoId: eq.id, descripcion: eq.descripcion,
      marca: eq.marca ?? "", modelo: eq.modelo ?? "",
      cantidad: cant, dias,
      precioUnitario: preciosCliente[eq.id] ?? eq.precioRenta,
      costoProveedor: mejorProveedor ? mejorProveedor.precio : costo,
      subtotal: (preciosCliente[eq.id] ?? eq.precioRenta) * cant * dias,
      costoTotal: (mejorProveedor ? mejorProveedor.precio : costo) * cant * dias,
      proveedorId: mejorProveedor ? mejorProveedor.proveedor.id : (eq.proveedorDefaultId ?? null),
      categoria: eq.categoria?.nombre ?? "",
    }]);
    setSelExt(""); setSelExtCant("1"); setSelExtDias(evento.diasEquipo);
  }

  // ── Registrar nuevo equipo proveedor en DB y agregar a cotización ──
  async function crearEquipoProveedor() {
    if (!nuevoEqForm.descripcion || !nuevoEqForm.categoriaId) return;
    setGuardandoEq(true);
    try {
      const res = await fetch("/api/equipos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          descripcion: nuevoEqForm.descripcion,
          marca: nuevoEqForm.marca || null,
          categoriaId: nuevoEqForm.categoriaId,
          tipo: listaTercero === "premium" ? "PREMIUM" : "EXTERNO",
          precioRenta: parseFloat(nuevoEqForm.precioRenta) || 0,
          costoProveedor: nuevoEqForm.costoProveedor ? parseFloat(nuevoEqForm.costoProveedor) : null,
          cantidadTotal: parseInt(nuevoEqForm.cantidadTotal) || 1,
          proveedorDefaultId: nuevoEqForm.proveedorId || null,
        }),
      });
      if (!res.ok) return;
      const { equipo: newEq } = await res.json();
      // Añadir al catálogo local
      setEquipos(prev => [...prev, newEq]);
      // Agregar línea a la cotización
      setLineasExterno(prev => [...prev, {
        id: uid(),
        equipoId: newEq.id,
        descripcion: newEq.descripcion,
        marca: newEq.marca ?? "",
        modelo: newEq.modelo ?? "",
        cantidad: 1,
        dias: parseInt(evento.diasEquipo) || 1,
        precioUnitario: newEq.precioRenta,
        costoProveedor: newEq.costoProveedor ?? 0,
        subtotal: newEq.precioRenta * 1 * (parseInt(evento.diasEquipo) || 1),
        costoTotal: (newEq.costoProveedor ?? 0) * 1 * (parseInt(evento.diasEquipo) || 1),
        proveedorId: newEq.proveedorDefaultId ?? null,
        categoria: newEq.categoria?.nombre ?? "",
      }]);
      setNuevoEqForm({ descripcion: "", marca: "", categoriaId: "", precioRenta: "", costoProveedor: "", cantidadTotal: "1", proveedorId: "" });
      setShowNuevoEqModal(false);
    } finally {
      setGuardandoEq(false);
    }
  }

  // ── Registrar nuevo equipo propio en DB ──
  async function crearEquipoPropio() {
    const f = nuevoEqPropioForm;
    const categoriaId = f.categoriaId || categoriasList[0]?.id || "";
    if (!f.marca.trim() || !f.descripcion.trim() || !f.precioRenta || !categoriaId) {
      toast.error("Completa todos los campos requeridos.");
      return;
    }
    setGuardandoEqPropio(true);
    try {
      const esExterno = f.tipo === "EXTERNO";
      const res = await fetch("/api/equipos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          descripcion: f.descripcion.trim(),
          marca: f.marca.trim() || null,
          modelo: f.modelo.trim() || null,
          categoriaId,
          tipo: f.tipo,
          precioRenta: parseFloat(f.precioRenta) || 0,
          cantidadTotal: esExterno ? (parseInt(f.cantidadTotal) || 1) : 1,
          costoProveedor: esExterno && f.costoProveedor ? parseFloat(f.costoProveedor) : null,
          proveedorDefaultId: esExterno ? (f.proveedorId || null) : null,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        toast.error(err?.error ? `No se pudo registrar: ${err.error}` : "No se pudo registrar el equipo. Intenta de nuevo.");
        return;
      }
      const { equipo: newEq } = await res.json();
      setEquipos(prev => [...prev, newEq]);
      const dias = parseInt(evento.diasEquipo) || 1;
      if (esExterno) {
        setLineasExterno(prev => [...prev, {
          id: uid(),
          equipoId: newEq.id,
          descripcion: newEq.descripcion,
          marca: newEq.marca ?? "",
          modelo: newEq.modelo ?? "",
          cantidad: 1,
          dias,
          precioUnitario: newEq.precioRenta,
          costoProveedor: newEq.costoProveedor ?? 0,
          subtotal: newEq.precioRenta * 1 * dias,
          costoTotal: (newEq.costoProveedor ?? 0) * 1 * dias,
          proveedorId: newEq.proveedorDefaultId ?? null,
          categoria: newEq.categoria?.nombre ?? "",
        }]);
      } else {
        setLineasEquipo(prev => [...prev, {
          id: uid(),
          equipoId: newEq.id,
          descripcion: newEq.descripcion,
          marca: newEq.marca ?? "",
          modelo: newEq.modelo ?? "",
          cantidad: 1,
          dias,
          precioUnitario: newEq.precioRenta,
          subtotal: newEq.precioRenta * 1 * dias,
          categoria: newEq.categoria.nombre,
          notas: "",
        }]);
      }
      toast.success(esExterno ? "Equipo de proveedor registrado y agregado ✓" : "Equipo registrado y agregado ✓");
      setNuevoEqPropioForm({ tipo: "PROPIO", marca: "", modelo: "", descripcion: "", precioRenta: "", categoriaId: "", costoProveedor: "", proveedorId: "", cantidadTotal: "1" });
      setNuevoEqPropioDescEditado(false);
      setShowNuevoEqPropioModal(false);
    } catch {
      toast.error("No se pudo registrar el equipo. Intenta de nuevo.");
    } finally {
      setGuardandoEqPropio(false);
    }
  }

  // ── Agregar equipo/concepto ocasional (sin registro en DB) ──
  function agregarOcasional() {
    if (!selOcDesc.trim() || !selOcPrecio) return;
    const precio = parseFloat(selOcPrecio) || 0;
    const cant = parseFloat(selOcCant) || 1;
    const dias = parseInt(selOcDias) || 1;
    setLineasOcasional(prev => [...prev, {
      id: uid(), descripcion: selOcDesc.trim(),
      cantidad: cant, dias, precioUnitario: precio,
      subtotal: precio * cant * dias,
    }]);
    setSelOcDesc(""); setSelOcPrecio(""); setSelOcCant("1"); setSelOcDias("1");
  }

  // ── Agregar accesorio del catálogo como concepto de cotización ──
  // El precio es del contexto: se precarga precioRenta (0 si null) y es editable.
  // Se persiste como línea "OTRO" (adicional), sin registro nuevo en DB.
  function agregarAccesorio() {
    const acc = accesoriosCatalogo.find(a => a.id === selAcc);
    if (!acc) return;
    const precio = parseFloat(selAccPrecio) || 0;
    const cant = parseFloat(selAccCant) || 1;
    const dias = parseInt(selAccDias) || 1;
    const nombre = [acc.nombre, acc.marca, acc.modelo].filter(Boolean).join(" · ");
    setLineasOcasional(prev => [...prev, {
      id: uid(), descripcion: nombre,
      cantidad: cant, dias, precioUnitario: precio,
      subtotal: precio * cant * dias,
    }]);
    setSelAcc(""); setSelAccPrecio(""); setSelAccCant("1"); setSelAccDias("1");
  }

  function updateExterno(id: string, field: "cantidad" | "dias" | "precioUnitario", val: number) {
    setLineasExterno(prev => prev.map(l => {
      if (l.id !== id) return l;
      const u = { ...l, [field]: val };
      u.subtotal = u.precioUnitario * u.cantidad * u.dias;
      u.costoTotal = u.costoProveedor * u.cantidad * u.dias;
      return u;
    }));
  }

  // ── Agregar rol técnico ──
  function agregarRol() {
    const rol = roles.find(r => r.id === selRol);
    if (!rol) return;
    const cant = parseFloat(selRolCant) || 1;
    const dias = parseInt(evento.diasOperacion) || 1;
    const nivel = rol.tipoPago === "POR_JORNADA" ? "AAA" : selRolNivel;
    const tarifa = getRolTarifa(rol, nivel, selRolJornada);
    setLineasOp(prev => [...prev, {
      id: uid(), rolTecnicoId: rol.id, descripcion: rol.nombre,
      nivel, jornada: selRolJornada, cantidad: cant, dias,
      precioUnitario: tarifa, subtotal: tarifa * cant * dias,
    }]);
    setSelRol(""); setSelRolCant("1");
  }

  function updateOp(id: string, field: keyof LineaOp, val: number) {
    setLineasOp(prev => prev.map(l => {
      if (l.id !== id) return l;
      const u = { ...l, [field]: val };
      u.subtotal = u.precioUnitario * u.cantidad * u.dias;
      return u;
    }));
  }

  // ── Agregar DJ ──
  function agregarDJ() {
    const horas = parseFloat(selDJHoras) || 1;
    const djRol = roles.find(r => r.nombre === "DJ");
    const tarifaDefault = djRol ? tarifaRol(djRol, selDJNivel, "CORTA") : 0;
    const tarifa = parseFloat(selDJTarifa) || tarifaDefault;
    setLineasDJ(prev => [...prev, {
      id: uid(), nivel: selDJNivel, horas, tarifa, subtotal: tarifa * horas,
    }]);
  }

  // ─── Cálculo del resumen ──────────────────────────────────────────────────
  const resumen = useMemo(() => {
    const subtotalEquiposBruto = lineasEquipo.reduce((s, l) => s + l.subtotal, 0);
    // Paquetes armados: entran a la base descontable junto con los equipos individuales.
    const subtotalPaquetes = lineasPaquete.reduce((s, l) => s + l.subtotal, 0);
    // Base sobre la que corren los descuentos (volumen, B2B, especial): equipos + paquetes.
    const baseDescuentable = subtotalEquiposBruto + subtotalPaquetes;
    // Externos: precio al cliente (sin descuento) y costo de proveedor (para viabilidad)
    const subtotalExternos = lineasExterno.reduce((s, l) => s + l.subtotal, 0);
    const costoExternos = lineasExterno.reduce((s, l) => s + l.costoTotal, 0);

    const subtotalJornadas = jornadasPlan.flatMap(j => j.slots).reduce((s, slot) => s + slot.tarifa * slot.cantidad, 0);
    const zonaBonus = zonaEvento === "BAJIO" ? 500 : zonaEvento === "NACIONAL" ? 800 : 0;
    const bonusZonaTotal = zonaBonus * numTecnicosZona;
    const subtotalOperacion = lineasOp.reduce((s, l) => s + l.subtotal, 0) + subtotalJornadas + bonusZonaTotal;
    const subtotalDJ = lineasDJ.reduce((s, l) => s + l.subtotal, 0);
    const subtotalTransporte = lineasLog.filter(l => l.tipo === "TRANSPORTE").reduce((s, l) => s + l.subtotal, 0);
    const subtotalComidas = lineasLog.filter(l => l.tipo === "COMIDA").reduce((s, l) => s + l.subtotal, 0);
    const subtotalHospedaje = lineasLog.filter(l => l.tipo === "HOSPEDAJE").reduce((s, l) => s + l.subtotal, 0);

    // Descuentos en cascada — solo sobre equipos Mainstage (propios)
    const pctV   = cfgPctVolumen  / 100;
    const pctB   = cfgPctB2b      / 100;
    const pctA   = cfgPctAnticipado / 100;

    // Auto-activar volumen si subtotal supera umbral (solo si no ha sido tocado manualmente)
    const debeAutoVolumen = baseDescuentable > cfgUmbralVolumen;
    const volumenEfectivo = volumenActivo;

    // 1) Descuento por volumen
    // Con patrocinio no corre ningún descuento: el equipo y los paquetes van en $0
    // y lo regalado se mide aparte (montoPatrocinio), no como descuento.
    const montoVolumen = volumenEfectivo && !esPatro ? baseDescuentable * pctV : 0;
    const basePostVolumen = baseDescuentable - montoVolumen;

    // 2) Descuento B2B (sobre base post-volumen)
    const montoB2b = b2bActivo && !esPatro ? basePostVolumen * pctB : 0;
    const basePostB2b = basePostVolumen - montoB2b;

    // 3) Descuento manual (% sobre base post-B2B, o $ fijo)
    const montoManual = manualActivo && !esPatro
      ? (manualEsMonto
          ? (parseFloat(manualValor) || 0)
          : basePostB2b * (parseFloat(manualValor) || 0) / 100)
      : 0;
    const pctManualEfectivo = manualActivo
      ? (manualEsMonto
          ? (basePostB2b > 0 ? montoManual / basePostB2b : 0)
          : (parseFloat(manualValor) || 0) / 100)
      : 0;
    // Preservados (legacy retrocompat)
    const montoDescuentoLegacy = esPatro ? 0 : subtotalEquiposBruto * (dMultidiaPreservado + dEspecialPreservado + dPatrocinioPreservado) + dFijoPreservado;

    // Neto descontado sobre la base combinada, repartido proporcionalmente entre
    // equipos y paquetes para conservar cada línea (y no alterar el pago anticipado).
    // Sin base descontable (cotización 100% de terceros y servicios) el descuento de
    // monto fijo no se puede repartir: se resta del total en vez de dejar netos negativos,
    // que contaminarían la base de comisión del vendedor.
    const descuentoGlobal = baseDescuentable === 0 ? (montoManual + montoDescuentoLegacy) : 0;
    const netoDescuentable = baseDescuentable === 0 || esPatro ? 0 : Math.max(0, basePostB2b - montoManual - montoDescuentoLegacy);
    const shareEquipos = baseDescuentable > 0 ? subtotalEquiposBruto / baseDescuentable : 0;
    const subtotalEquiposNeto = netoDescuentable * shareEquipos;
    const subtotalPaquetesNeto = netoDescuentable - subtotalEquiposNeto;

    const montoDescuento = montoVolumen + montoB2b + montoManual + montoDescuentoLegacy;
    const descuentoTotalPct = baseDescuentable > 0 ? montoDescuento / baseDescuentable : 0;

    // Pago anticipado (sobre equipos neto, NO modifica total principal)
    const montoPagoAnticipadoFinal = pagoAnticipadoActivo ? subtotalEquiposNeto * pctA : 0;

    const subtotalOcasionales = lineasOcasional.reduce((s, l) => s + l.subtotal, 0);
    const subtotalChofer = incluirChofer ? 500 : 0;
    const resto = subtotalExternos + subtotalOcasionales + subtotalOperacion + subtotalDJ + subtotalTransporte + subtotalComidas + subtotalHospedaje + subtotalChofer;
    // Patrocinio total o intercambio: no se cobra nada. Costo operativo: se cobra el resto.
    const baseTotal = esPatro
      ? (cobraOperativo(patroModalidad) ? resto : 0)
      : subtotalEquiposNeto + subtotalPaquetesNeto + resto - descuentoGlobal;
    // Valor comercial regalado: precio de lista menos lo que sí se cobra (sin IVA).
    const montoPatrocinio = esPatro ? Math.max(0, baseDescuentable + resto - baseTotal) : 0;

    // Comisión interna / Gastos de producción
    const gastosProduccionMonto = gastosActivo
      ? (gastosEsMonto
          ? (parseFloat(gastosValor) || 0)
          : baseTotal * (parseFloat(gastosValor) || 0) / 100)
      : 0;
    const gastosProduccionPct = !gastosEsMonto ? (parseFloat(gastosValor) || 0) / 100 : 0;

    const total = baseTotal + gastosProduccionMonto;
    const montoIva = aplicaIva ? total * IVA : 0;
    const granTotal = total + montoIva;
    const totalConPagoAnticipado = granTotal - montoPagoAnticipadoFinal;

    // Costo real = lo que pagamos a técnicos (tabulador) + logística + proveedor de equipos externos.
    // Equipo propio = sin costo (ya capitalizado), su renta es margen puro.
    // lineasOp = lo que le cobramos al cliente por operación → NO es un costo, es ingreso.
    const costos = subtotalJornadas                                  // pago real a técnicos (tabulador)
      + bonusZonaTotal                                               // bonus de zona que pagamos
      + lineasDJ.reduce((s, l) => s + l.subtotal, 0)               // DJ externo (pass-through)
      + subtotalTransporte + subtotalComidas + subtotalHospedaje     // logística / viáticos / hospedaje
      + costoExternos;                                               // lo que pagamos al proveedor de equipo externo

    const utilidad = total - costos;
    const pctUtilidad = total > 0 ? utilidad / total : 0;

    const semaforo = pctUtilidad >= VIABILIDAD.IDEAL ? "IDEAL"
      : pctUtilidad >= VIABILIDAD.REGULAR ? "REGULAR"
      : pctUtilidad >= VIABILIDAD.MINIMO ? "MINIMO" : "RIESGO";

    return {
      subtotalEquiposBruto, subtotalPaquetes, subtotalPaquetesNeto, subtotalExternos, subtotalOcasionales, costoExternos,
      subtotalOperacion, subtotalDJ, subtotalChofer,
      subtotalTransporte, subtotalComidas, subtotalHospedaje,
      montoVolumen, basePostVolumen, montoB2b, basePostB2b,
      montoManual, pctManualEfectivo,
      descuentoTotalPct, montoDescuento,
      subtotalEquiposNeto, gastosProduccionMonto, gastosProduccionPct, baseTotal,
      total, montoIva, granTotal,
      montoPagoAnticipadoFinal, totalConPagoAnticipado,
      montoPatrocinio,
      debeAutoVolumen,
      costos, utilidad, pctUtilidad, semaforo,
      zonaBonus, bonusZonaTotal,
    };
  }, [lineasEquipo, lineasPaquete, lineasExterno, lineasOcasional, lineasOp, lineasDJ, lineasLog, jornadasPlan,
    volumenActivo, b2bActivo, manualActivo, manualEsMonto, manualValor, pagoAnticipadoActivo,
    cfgUmbralVolumen, cfgPctVolumen, cfgPctB2b, cfgPctAnticipado, cfgMaxManual,
    dMultidiaPreservado, dEspecialPreservado, dPatrocinioPreservado, dFijoPreservado,
    aplicaIva, incluirChofer, zonaEvento, numTecnicosZona,
    gastosActivo, gastosEsMonto, gastosValor, esPatro, patroModalidad]);

  const sem = SEMAFORO_STYLE[resumen.semaforo];

  // Auto-activar descuento por volumen si supera el umbral (y el usuario no lo ha desactivado manualmente)
  useEffect(() => {
    // En modo edición, no auto-activar: el usuario controla esto manualmente
    if (!volumenManualToggle && !editId) {
      setVolumenActivo(resumen.debeAutoVolumen);
    }
  }, [resumen.debeAutoVolumen, volumenManualToggle, editId]);

  // ── Auto-save con debounce (solo en modo edición, tras inicialización) ──
  useEffect(() => {
    if (!editId || !isInitialized.current) return;
    setAutoSaved(false);
    const timer = setTimeout(async () => {
      const cId = resolvedClienteId || clienteId || manualClienteId;
      if (!cId) return; // sin cliente no se puede guardar
      // No disparar si ya hay un guardado (manual o automático) en curso —
      // evita la carrera que duplicaba líneas de la cotización.
      if (savingLockRef.current) return;
      savingLockRef.current = true;
      setAutoSaving(true);
      try {
        const todasLineasAuto = [
          ...lineasEquipo.map(l => ({
            tipo: "EQUIPO_PROPIO", descripcion: l.descripcion, marca: l.marca, modelo: l.modelo,
            cantidad: l.cantidad, dias: l.dias, precioUnitario: l.precioUnitario,
            costoUnitario: 0, subtotal: l.subtotal,
            esExterno: false, esIncluido: false, equipoId: l.equipoId,
            notas: buildNotasValue(l.categoria, l.notas ?? ''),
            ...(l.deficit ?? {}),
          })),
          ...lineasPaquete.map(l => ({
            tipo: "PAQUETE", descripcion: l.nombre,
            cantidad: l.cantidad, dias: l.dias, precioUnitario: l.precioUnitario,
            costoUnitario: 0, subtotal: l.subtotal,
            esExterno: false, esIncluido: false,
            notas: l.categoria ? `cat:${l.categoria}` : null,
            notasInternas: JSON.stringify({ paqueteId: l.productoId, componentes: l.componentes }),
          })),
          ...lineasExterno.map(l => ({
            tipo: "EQUIPO_EXTERNO", descripcion: l.descripcion, marca: l.marca, modelo: l.modelo,
            cantidad: l.cantidad, dias: l.dias, precioUnitario: l.precioUnitario,
            costoUnitario: l.costoProveedor,
            subtotal: l.subtotal, esExterno: true, esIncluido: false, equipoId: l.equipoId,
            proveedorId: l.proveedorId ?? null,
            notas: l.categoria ? `cat:${l.categoria}` : null,
          })),
          ...lineasOp.map(l => ({
            tipo: "OPERACION_TECNICA", descripcion: l.descripcion,
            nivel: l.nivel, jornada: l.jornada, cantidad: l.cantidad, dias: l.dias,
            precioUnitario: l.precioUnitario, costoUnitario: l.precioUnitario,
            subtotal: l.subtotal, esExterno: false, esIncluido: false, rolTecnicoId: l.rolTecnicoId,
          })),
          ...jornadasPlan.flatMap(j =>
            j.slots
              .filter(s => s.rolId && s.tarifa > 0)
              .map(s => ({
                tipo: "OPERACION_TECNICA",
                descripcion: `${s.rolNombre} (${j.tipo === "MONTAJE" ? "Montaje" : j.tipo === "OPERACION" ? "Operación" : j.tipo === "DESMONTAJE" ? "Desmontaje" : j.tipo}${j.fecha ? ` · ${j.fecha}` : ""})`,
                nivel: s.nivel, jornada: s.jornada,
                cantidad: s.cantidad, dias: 1,
                precioUnitario: s.tarifa, costoUnitario: s.tarifa,
                subtotal: s.tarifa * s.cantidad,
                esExterno: false, esIncluido: false,
                rolTecnicoId: s.rolId,
                notas: "from:jornada",
              }))
          ),
          ...lineasDJ.map(l => ({
            tipo: "DJ", descripcion: `DJ ${l.nivel} (${l.horas}h)`,
            nivel: l.nivel, cantidad: l.horas, dias: 1,
            precioUnitario: l.tarifa, costoUnitario: l.tarifa,
            subtotal: l.subtotal, esExterno: false, esIncluido: false,
          })),
          ...lineasLog.map(l => ({
            tipo: l.tipo, descripcion: l.concepto, cantidad: l.cantidad, dias: l.dias,
            precioUnitario: l.precioUnitario, costoUnitario: l.precioUnitario,
            subtotal: l.subtotal, esExterno: false, esIncluido: false,
          })),
          ...lineasOcasional.map(l => ({
            tipo: "OTRO", descripcion: l.descripcion, cantidad: l.cantidad, dias: l.dias,
            precioUnitario: l.precioUnitario, costoUnitario: 0,
            subtotal: l.subtotal, esExterno: false, esIncluido: false,
          })),
          ...(resumen.bonusZonaTotal > 0 ? [{
            tipo: "OPERACION_TECNICA",
            descripcion: `Extra de zona ${zonaEvento === "BAJIO" ? "Bajío" : "Nacional"} · ${numTecnicosZona} técnico${numTecnicosZona !== 1 ? "s" : ""}`,
            cantidad: numTecnicosZona, dias: 1,
            precioUnitario: resumen.zonaBonus, costoUnitario: resumen.zonaBonus,
            subtotal: resumen.bonusZonaTotal, esExterno: false, esIncluido: false,
            notas: "zona:bonus",
          }] : []),
        ];

        const autoPayload = {
          clienteId: cId,
          ...evento,
          zonaEvento,
          numTecnicosZona,
          personasViaticos: personasViaticosManual !== "" ? personasViaticos : null,
          comidasPorDia: parseInt(comidasPorDia) || 1,
          diasComidas,
          notasSecciones: (() => { const n = notasSeccionesVigentes(); return Object.keys(n).length > 0 ? JSON.stringify(n) : null; })(),
          jornadasPlan: jornadasPlan.length > 0 ? jornadasPlan : null,
          observaciones,
          lineas: todasLineasAuto,
          subtotalEquiposBruto: resumen.subtotalEquiposBruto,
          descuentoVolumenPct: volumenActivo ? cfgPctVolumen / 100 : 0,
          descuentoB2bPct: b2bActivo ? cfgPctB2b / 100 : 0,
          descuentoMultidiaPct: dMultidiaPreservado,
          descuentoEspecialPct: dEspecialPreservado,
          descuentoEspecialNota: dEspecialNotaPreservada,
          descuentoPatrocinioPct: dPatrocinioPreservado,
          descuentoPatrocinioNota: dPatrocinioNotaPreservada,
          descuentoFamilyFriendsPct: manualActivo && !manualEsMonto ? (parseFloat(manualValor) || 0) / 100 : 0,
          descuentoFijoMonto: manualActivo && manualEsMonto ? (parseFloat(manualValor) || 0) : (dFijoPreservado || 0),
          descuentoManualRazon: manualActivo ? manualRazon : null,
          descuentoManualEsMonto: manualActivo && manualEsMonto,
          descuentoTotalPct: resumen.descuentoTotalPct,
          montoDescuento: resumen.montoDescuento,
          montoBeneficio: resumen.montoDescuento,
          subtotalEquiposNeto: resumen.subtotalEquiposNeto,
          pagoAnticipadoActivo,
          pagoAnticipadoFecha: pagoAnticipadoFecha || null,
          pagoAnticipadoTexto: pagoAnticipadoActivo ? (pagoAnticipadoTexto || cfgTextoAnticipado.replace("{pct}", String(cfgPctAnticipado))) : null,
          subtotalPaquetes: resumen.subtotalPaquetes,
          subtotalTerceros: resumen.subtotalExternos + resumen.subtotalOcasionales,
          subtotalOperacion: resumen.subtotalOperacion + resumen.subtotalDJ,
          subtotalTransporte: resumen.subtotalTransporte,
          subtotalComidas: resumen.subtotalComidas,
          subtotalHospedaje: resumen.subtotalHospedaje,
          total: resumen.total,
          aplicaIva,
          incluirChofer,
          montoIva: resumen.montoIva,
          granTotal: resumen.granTotal,
          costosTotalesEstimados: resumen.costos,
          utilidadEstimada: resumen.utilidad,
          porcentajeUtilidad: resumen.pctUtilidad,
          ...camposPatrocinio(),
        };

        await fetch(`/api/cotizaciones/${editId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(autoPayload),
        });
        setAutoSaved(true);
        // Ocultar el indicador tras 3 segundos
        setTimeout(() => setAutoSaved(false), 3000);
      } catch {
        // Silencioso — no interrumpir al usuario con errores de red
      } finally {
        setAutoSaving(false);
        savingLockRef.current = false;
      }
    }, 2000);
    autoSaveTimerRef.current = timer;
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    editId,
    evento, observaciones, aplicaIva, incluirChofer,
    lineasEquipo, lineasPaquete, lineasExterno, lineasOp, lineasDJ, lineasLog, lineasOcasional,
    jornadasPlan, notasSecciones, zonaEvento, numTecnicosZona,
    personasViaticosManual, comidasPorDia,
    volumenActivo, b2bActivo, manualActivo, manualEsMonto, manualValor, manualRazon,
    pagoAnticipadoActivo, pagoAnticipadoFecha, pagoAnticipadoTexto,
    patroModalidad, patroContra, patroValorRecibido,
  ]);

  // Campos de patrocinio para el guardado. Con patrocinio se apagan los descuentos
  // guardados: el valor regalado vive en montoPatrocinio, no en los descuentos.
  function camposPatrocinio() {
    if (!esPatro) {
      return { naturaleza: "VENTA", patrocinioModalidad: null, patrocinioContraprestacion: null, patrocinioValorRecibido: 0, montoPatrocinio: 0 };
    }
    return {
      naturaleza: "PATROCINIO",
      patrocinioModalidad: patroModalidad,
      patrocinioContraprestacion: patroContra.trim() || null,
      patrocinioValorRecibido: patroModalidad === "INTERCAMBIO" ? (parseFloat(patroValorRecibido) || 0) : 0,
      montoPatrocinio: resumen.montoPatrocinio,
      descuentoVolumenPct: 0, descuentoB2bPct: 0, descuentoMultidiaPct: 0,
      descuentoEspecialPct: 0, descuentoPatrocinioPct: 0,
      descuentoFamilyFriendsPct: 0, descuentoFijoMonto: 0, descuentoManualEsMonto: false,
      descuentoManualRazon: null, pagoAnticipadoActivo: false,
    };
  }

  // ── Guardar ──
  async function guardar() {
    const tId = resolvedTratoId || tratoId || manualTratoId;
    const cId = resolvedClienteId || clienteId || manualClienteId;
    if (!cId) {
      setClienteSelectorError(true);
      setError("Selecciona un cliente para continuar");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    // Bloqueo: tipo de evento y tipo de servicio son obligatorios para avanzar.
    if (!evento.tipoEvento) {
      setError("Selecciona el tipo de evento para continuar");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    if (!evento.tipoServicio) {
      setError("Selecciona el tipo de servicio para continuar");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    setClienteSelectorError(false);

    // Precios cambiados a mano que aún no son precio especial del cliente:
    // se ofrece guardarlos una sola vez, antes de guardar la cotización.
    const pendientes = new Map<string, { equipoId: string; precio: number; nombre: string }>();
    for (const l of [...lineasEquipo, ...lineasExterno]) {
      if (!l.equipoId) continue;
      const base = preciosCliente[l.equipoId] ?? equipos.find(e => e.id === l.equipoId)?.precioRenta;
      if (base == null || l.precioUnitario === base) continue;
      pendientes.set(l.equipoId, {
        equipoId: l.equipoId,
        precio: l.precioUnitario,
        nombre: [l.marca, l.modelo].filter(Boolean).join(" ") || l.descripcion,
      });
    }
    if (pendientes.size > 0) {
      const lista = [...pendientes.values()];
      const recordar = await confirm({
        message: `Cambiaste el precio de ${lista.length === 1 ? "1 equipo" : `${lista.length} equipos`}:\n\n` +
          lista.map(p => `• ${p.nombre}: ${formatCurrency(p.precio)}`).join("\n") +
          `\n\n¿Lo guardo como precio especial de este cliente para próximas cotizaciones?`,
        danger: false,
        confirmText: "Sí, guardar precio especial",
        cancelText: "Solo en esta cotización",
      });
      if (recordar) {
        const resultados = await Promise.all(lista.map(async p => {
          const precioOriginal = equipos.find(e => e.id === p.equipoId)?.precioRenta ?? null;
          try {
            const res = await fetch(`/api/clientes/${cId}/precios-equipos`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ equipoId: p.equipoId, precio: p.precio, precioOriginal }),
            });
            return res.ok ? { ...p, precioOriginal } : null;
          } catch { return null; }
        }));
        const ok = resultados.filter((r): r is NonNullable<typeof r> => r !== null);
        if (ok.length > 0) {
          setPreciosCliente(prev => ({ ...prev, ...Object.fromEntries(ok.map(r => [r.equipoId, r.precio])) }));
          setPreciosClienteOriginal(prev => ({ ...prev, ...Object.fromEntries(ok.map(r => [r.equipoId, r.precioOriginal])) }));
        }
        if (ok.length < lista.length) toast.error(`No se pudieron guardar ${lista.length - ok.length} precio(s) especial(es).`);
        else toast.success(ok.length === 1 ? "Precio especial guardado ✓" : `${ok.length} precios especiales guardados ✓`);
      }
    }

    setSaving(true); setError("");

    // Cancela el autoguardado pendiente y espera a que termine uno ya en vuelo,
    // para que nunca coincidan dos PATCH reemplazando las líneas de la cotización
    // al mismo tiempo (eso duplicaba equipos/personal/otros al guardar).
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    while (savingLockRef.current) {
      await new Promise((r) => setTimeout(r, 50));
    }
    savingLockRef.current = true;

    const todasLineas = [
      ...lineasEquipo.map(l => ({
        tipo: "EQUIPO_PROPIO", descripcion: l.descripcion, marca: l.marca, modelo: l.modelo,
        cantidad: l.cantidad, dias: l.dias, precioUnitario: l.precioUnitario,
        costoUnitario: 0, subtotal: l.subtotal,
        esExterno: false, esIncluido: false, equipoId: l.equipoId,
        notas: buildNotasValue(l.categoria, l.notas ?? ''),
        ...(l.deficit ?? {}),
      })),
      ...lineasPaquete.map(l => ({
        tipo: "PAQUETE", descripcion: l.nombre,
        cantidad: l.cantidad, dias: l.dias, precioUnitario: l.precioUnitario,
        costoUnitario: 0, subtotal: l.subtotal,
        esExterno: false, esIncluido: false,
        notas: l.categoria ? `cat:${l.categoria}` : null,
        notasInternas: JSON.stringify({ paqueteId: l.productoId, componentes: l.componentes }),
      })),
      ...lineasExterno.map(l => ({
        tipo: "EQUIPO_EXTERNO", descripcion: l.descripcion, marca: l.marca, modelo: l.modelo,
        cantidad: l.cantidad, dias: l.dias, precioUnitario: l.precioUnitario,
        costoUnitario: l.costoProveedor, // guardamos el costo del proveedor para recuperarlo en edición
        subtotal: l.subtotal,
        esExterno: true, esIncluido: false, equipoId: l.equipoId,
        proveedorId: l.proveedorId ?? null,
        notas: l.categoria ? `cat:${l.categoria}` : null,
      })),
      ...lineasOp.map(l => ({
        tipo: "OPERACION_TECNICA", descripcion: l.descripcion,
        nivel: l.nivel, jornada: l.jornada, cantidad: l.cantidad, dias: l.dias,
        precioUnitario: l.precioUnitario, costoUnitario: l.precioUnitario,
        subtotal: l.subtotal, esExterno: false, esIncluido: false, rolTecnicoId: l.rolTecnicoId,
      })),
      ...jornadasPlan.flatMap(j =>
        j.slots
          .filter(s => s.rolId && s.tarifa > 0)
          .map(s => ({
            tipo: "OPERACION_TECNICA",
            descripcion: `${s.rolNombre} (${j.tipo === "MONTAJE" ? "Montaje" : j.tipo === "OPERACION" ? "Operación" : j.tipo === "DESMONTAJE" ? "Desmontaje" : j.tipo}${j.fecha ? ` · ${j.fecha}` : ""})`,
            nivel: s.nivel, jornada: s.jornada,
            cantidad: s.cantidad, dias: 1,
            precioUnitario: s.tarifa, costoUnitario: s.tarifa,
            subtotal: s.tarifa * s.cantidad,
            esExterno: false, esIncluido: false,
            rolTecnicoId: s.rolId,
            notas: "from:jornada",
          }))
      ),
      ...lineasDJ.map(l => ({
        tipo: "DJ", descripcion: `DJ ${l.nivel} (${l.horas}h)`,
        nivel: l.nivel, cantidad: l.horas, dias: 1,
        precioUnitario: l.tarifa, costoUnitario: l.tarifa,
        subtotal: l.subtotal, esExterno: false, esIncluido: false,
      })),
      ...lineasLog.map(l => ({
        tipo: l.tipo, descripcion: l.concepto, cantidad: l.cantidad, dias: l.dias,
        precioUnitario: l.precioUnitario, costoUnitario: l.precioUnitario,
        subtotal: l.subtotal, esExterno: false, esIncluido: false,
      })),
      ...lineasOcasional.map(l => ({
        tipo: "OTRO", descripcion: l.descripcion, cantidad: l.cantidad, dias: l.dias,
        precioUnitario: l.precioUnitario, costoUnitario: 0,
        subtotal: l.subtotal, esExterno: false, esIncluido: false,
      })),
      // Comisión interna como línea OTRO al guardar
      ...(gastosActivo && resumen.gastosProduccionMonto > 0 ? [{
        tipo: "OTRO", descripcion: "Gastos de Producción", cantidad: 1, dias: 1,
        precioUnitario: resumen.gastosProduccionMonto, costoUnitario: 0,
        subtotal: resumen.gastosProduccionMonto, esExterno: false, esIncluido: false,
      }] : []),
      ...(resumen.bonusZonaTotal > 0 ? [{
        tipo: "OPERACION_TECNICA",
        descripcion: `Extra de zona ${zonaEvento === "BAJIO" ? "Bajío" : "Nacional"} · ${numTecnicosZona} técnico${numTecnicosZona !== 1 ? "s" : ""}`,
        cantidad: numTecnicosZona, dias: 1,
        precioUnitario: resumen.zonaBonus, costoUnitario: resumen.zonaBonus,
        subtotal: resumen.bonusZonaTotal, esExterno: false, esIncluido: false,
        notas: "zona:bonus",
      }] : []),
    ];

    const payload = {
      tratoId: tId || null, clienteId: cId, ...evento,
      paqueteId: paqueteBaseId || null,
      sustituciones: sustituciones.length ? sustituciones : null,
      zonaEvento,
      numTecnicosZona,
      personasViaticos: personasViaticosManual !== "" ? personasViaticos : null,
      comidasPorDia: parseInt(comidasPorDia) || 1,
      diasComidas,
      notasSecciones: (() => { const n = notasSeccionesVigentes(); return Object.keys(n).length > 0 ? JSON.stringify(n) : null; })(),
      jornadasPlan: jornadasPlan.length > 0 ? jornadasPlan : null,
      observaciones,
      lineas: todasLineas,
      // Descuentos
      subtotalEquiposBruto: resumen.subtotalEquiposBruto,
      descuentoVolumenPct:      volumenActivo  ? cfgPctVolumen  / 100 : 0,
      descuentoB2bPct:           b2bActivo      ? cfgPctB2b      / 100 : 0,
      descuentoMultidiaPct:      dMultidiaPreservado,
      descuentoEspecialPct:      dEspecialPreservado,
      descuentoEspecialNota:     dEspecialNotaPreservada,
      descuentoPatrocinioPct:    dPatrocinioPreservado,
      descuentoPatrocinioNota:   dPatrocinioNotaPreservada,
      // Manual: guarda en FamilyFriendsPct (%) o FijoMonto ($) según modo
      descuentoFamilyFriendsPct: manualActivo && !manualEsMonto ? (parseFloat(manualValor) || 0) / 100 : 0,
      descuentoFijoMonto:        manualActivo && manualEsMonto  ? (parseFloat(manualValor) || 0) : (dFijoPreservado || 0),
      descuentoManualRazon:      manualActivo ? manualRazon : null,
      descuentoManualEsMonto:    manualActivo && manualEsMonto,
      descuentoTotalPct:  resumen.descuentoTotalPct,
      montoDescuento:     resumen.montoDescuento,
      montoBeneficio:     resumen.montoDescuento,
      subtotalEquiposNeto: resumen.subtotalEquiposNeto,
      // Pago anticipado
      pagoAnticipadoActivo:  pagoAnticipadoActivo,
      pagoAnticipadoFecha:   pagoAnticipadoFecha || null,
      pagoAnticipadoTexto:   pagoAnticipadoActivo ? (pagoAnticipadoTexto || cfgTextoAnticipado.replace("{pct}", String(cfgPctAnticipado))) : null,
      subtotalPaquetes: resumen.subtotalPaquetes,
      subtotalTerceros: resumen.subtotalExternos + resumen.subtotalOcasionales + (gastosActivo ? resumen.gastosProduccionMonto : 0),
      subtotalOperacion: resumen.subtotalOperacion + resumen.subtotalDJ,
      subtotalTransporte: resumen.subtotalTransporte,
      subtotalComidas: resumen.subtotalComidas,
      subtotalHospedaje: resumen.subtotalHospedaje,
      total: resumen.total,
      aplicaIva,
      incluirChofer,
      montoIva: resumen.montoIva,
      granTotal: resumen.granTotal,
      costosTotal: resumen.costos,
      utilidadEstimada: resumen.utilidad,
      porcentajeUtilidad: resumen.pctUtilidad,
      // Comisión interna
      gastosProduccionActivo: gastosActivo,
      gastosProduccionEsMonto: gastosEsMonto,
      gastosProduccionPct: !gastosEsMonto ? (parseFloat(gastosValor) || 0) / 100 : 0,
      gastosProduccionMonto: gastosActivo ? resumen.gastosProduccionMonto : 0,
      ...camposPatrocinio(),
    };

    try {
      // Modo edición: PATCH al ID existente
      if (editId) {
        const res = await fetch(`/api/cotizaciones/${editId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) { const d = await res.json(); setError(d.error || "Error"); setSaving(false); return; }
        router.push(`/cotizaciones/${editId}`);
        return;
      }
      // Modo nuevo: POST
      const res = await fetch("/api/cotizaciones", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) { const d = await res.json(); setError(d.error || "Error desconocido al crear"); setSaving(false); return; }
      const { cotizacion } = await res.json();
      router.push(`/cotizaciones/${cotizacion.id}`);
    } catch (e) { setError(`Error de conexión: ${e instanceof Error ? e.message : String(e)}`); setSaving(false); }
    finally { savingLockRef.current = false; }
  }

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="ms-h1">{editId ? "Editar Cotización" : "Nueva Cotización"}</h1>
          {clienteNombre && <p className="text-[#B3985B] text-sm mt-0.5">{clienteNombre}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => router.back()} className="px-4 py-2 rounded-lg border border-[#333] text-gray-400 hover:text-white text-sm">Cancelar</button>
          <button onClick={guardar} disabled={saving} className="px-6 py-2.5 rounded-lg bg-[#B3985B] text-black font-semibold text-sm hover:bg-[#c9a96a] disabled:opacity-50">
            {saving ? "Guardando..." : editId ? "Guardar cambios" : "Guardar borrador"}
          </button>
        </div>
        {editId && (
          <div className="text-xs text-right mt-1 min-h-[16px]">
            {autoSaving && <span className="text-gray-500">Guardando automáticamente...</span>}
            {!autoSaving && autoSaved && <span className="text-green-500">✓ Guardado automáticamente</span>}
          </div>
        )}
      </div>

      {error &&<div className="mb-4 bg-red-900/20 border border-red-700 text-red-400 text-sm px-4 py-3 rounded-lg">{error}</div>}

      {/* ── Selector de cliente cuando no vienen params en URL ── */}
      {noParams && (
        <div className="mb-5 bg-[#111] border border-[#262626] rounded-xl p-5">
          <p className="text-xs font-semibold text-[#B3985B] uppercase tracking-wider mb-4">Datos del cliente</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Cliente searchable */}
            <div>
              <label className="block text-xs text-gray-400 mb-1.5">
                Cliente <span className="text-red-400">*</span>
              </label>
              <div className="relative">
                <input
                  id="manual-cliente-input"
                  type="text"
                  value={manualClienteId ? manualClienteNombre : manualClienteQuery}
                  onChange={async e => {
                    const q = e.target.value;
                    setManualClienteQuery(q);
                    setManualClienteId("");
                    setManualClienteNombre("");
                    setClienteSelectorError(false);
                    setManualClienteOpen(true);
                    if (q.length >= 1) {
                      const res = await fetch(`/api/clientes?q=${encodeURIComponent(q)}&limit=10`);
                      const d = await res.json();
                      setManualClienteResults(d.clientes ?? []);
                    } else {
                      setManualClienteResults([]);
                    }
                  }}
                  onFocus={() => setManualClienteOpen(true)}
                  onBlur={() => setTimeout(() => setManualClienteOpen(false), 200)}
                  placeholder="Buscar cliente..."
                  className={`w-full bg-[#0d0d0d] border rounded-lg px-3 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-[#B3985B]/60 transition-colors ${
                    clienteSelectorError && !manualClienteId
                      ? 'border-red-500'
                      : manualClienteId
                      ? 'border-[#B3985B]/40 text-[#B3985B]'
                      : 'border-[#262626]'
                  }`}
                />
                {manualClienteOpen && manualClienteResults.length > 0 && (
                  <div className="absolute z-50 top-full mt-1 left-0 right-0 bg-[#111] border border-[#262626] rounded-lg shadow-xl max-h-52 overflow-y-auto">
                    {manualClienteResults.map(c => (
                      <button
                        key={c.id}
                        type="button"
                        onMouseDown={() => {
                          setManualClienteId(c.id);
                          setManualClienteNombre(`${c.nombre}${c.empresa ? ` · ${c.empresa}` : ''}`);
                          setManualClienteQuery(`${c.nombre}${c.empresa ? ` · ${c.empresa}` : ''}`);
                          setManualClienteOpen(false);
                          setClienteSelectorError(false);
                          // Cargar tratos del cliente
                          fetch(`/api/tratos?clienteId=${c.id}`).then(r => r.json()).then(d => {
                            setManualTratos((d.tratos ?? []).filter((t: {etapa:string}) => !['VENTA_CERRADA','VENTA_PERDIDA'].includes(t.etapa)));
                          });
                          // Cargar precios especiales del cliente
                          fetch(`/api/clientes/${c.id}/precios-equipos`).then(r => r.json()).then(pd => {
                            if (pd?.precios) {
                              const mapa: Record<string, number> = {};
                              const mapaOrig: Record<string, number | null> = {};
                              for (const [eqId, v] of Object.entries(pd.precios as Record<string, { precio: number; precioOriginal: number | null }>)) {
                                mapa[eqId] = v.precio;
                                mapaOrig[eqId] = v.precioOriginal ?? null;
                              }
                              setPreciosCliente(mapa);
                              setPreciosClienteOriginal(mapaOrig);
                            }
                          });
                        }}
                        className="w-full text-left px-4 py-2.5 hover:bg-[#1a1a1a] transition-colors"
                      >
                        <p className="text-sm text-white">{c.nombre}</p>
                        {c.empresa && <p className="text-xs text-gray-500">{c.empresa}</p>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {clienteSelectorError && !manualClienteId && (
                <p className="text-red-400 text-xs mt-1">Selecciona un cliente para continuar</p>
              )}
            </div>

            {/* Trato vinculado (opcional) */}
            <div>
              <label className="block text-xs text-gray-400 mb-1.5">
                Oportunidad vinculada <span className="text-gray-600">(opcional)</span>
              </label>
              <select
                value={manualTratoId}
                onChange={e => setManualTratoId(e.target.value)}
                disabled={!manualClienteId}
                className="w-full bg-[#0d0d0d] border border-[#262626] rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#B3985B]/60 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <option value="">— Sin oportunidad vinculada —</option>
                {manualTratos.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.tipoEvento ?? 'Evento'}{t.nombreEvento ? ` — ${t.nombreEvento}` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}

      {/* ── Briefing del trato ── */}
      {(tratoNotas || tratoArchivos.length > 0 || tratoFormEstado === "COMPLETADO") && (
        <details className="mb-5 bg-[#0d0d0d] border border-[#B3985B]/30 rounded-xl group" open>
          <summary className="flex items-center gap-3 px-5 py-3 cursor-pointer select-none">
            <span className="text-[#B3985B] text-xs font-semibold uppercase tracking-wider">Briefing del cliente</span>
            {tratoFormEstado === "COMPLETADO" && (
              <span className="text-xs bg-green-900/30 text-green-400 px-2 py-0.5 rounded">Formulario completado ✓</span>
            )}
            {tratoArchivos.length > 0 && (
              <span className="text-gray-600 text-xs">{tratoArchivos.length} archivo{tratoArchivos.length !== 1 ? "s" : ""}</span>
            )}
            <span className="text-gray-600 text-xs ml-auto group-open:hidden">▶ ver</span>
            <span className="text-gray-600 text-xs ml-auto hidden group-open:inline">▼ ocultar</span>
          </summary>
          <div className="px-5 pb-4 space-y-4">
            {tratoFormEstado === "COMPLETADO" && resolvedTratoId && (
              <div className="flex items-center justify-between bg-[#111] rounded-lg px-3 py-2">
                <p className="text-green-400 text-xs">El prospecto completó el formulario de descubrimiento</p>
                <a
                  href={`/api/tratos/${resolvedTratoId}/form-pdf`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1.5 bg-[#1a1a1a] hover:bg-[#222] border border-[#333] text-gray-300 hover:text-white text-xs font-medium px-3 py-1.5 rounded-lg transition-colors"
                >
                  ↓ Ver formulario PDF
                </a>
              </div>
            )}
            {tratoNotas && (
              <pre className="text-gray-300 text-sm leading-relaxed whitespace-pre-wrap font-sans">{tratoNotas}</pre>
            )}
            {tratoArchivos.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2 sm:grid-cols-4 border-t border-[#1a1a1a] pt-3">
                {tratoArchivos.map((a) => {
                  const esImagen = a.tipo === "IMAGEN" || /\.(jpe?g|png|gif|webp|heic)$/i.test(a.url);
                  return (
                    <a key={a.id} href={a.url} target="_blank" rel="noreferrer"
                      className="ms-card rounded-lg overflow-hidden hover:border-[#B3985B]/40 transition-colors">
                      {esImagen ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={a.url} alt={a.nombre} className="w-full h-20 object-cover" />
                      ) : (
                        <div className="flex items-center gap-2 px-3 py-3">
                          <span className="text-gray-500">
                            {/\.pdf$/i.test(a.url) ? <File strokeWidth={1.75} className="w-5 h-5" /> : /\.(doc|docx)$/i.test(a.url) ? <FileText strokeWidth={1.75} className="w-5 h-5" /> : /\.(xls|xlsx)$/i.test(a.url) ? <BarChart3 strokeWidth={1.75} className="w-5 h-5" /> : <Paperclip strokeWidth={1.75} className="w-5 h-5" />}
                          </span>
                          <span className="text-gray-400 text-xs truncate">{a.nombre}</span>
                        </div>
                      )}
                      <p className="px-2 py-1 text-gray-600 text-xs truncate border-t border-[#1a1a1a]">{a.nombre}</p>
                    </a>
                  );
                })}
              </div>
            )}
          </div>
        </details>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 space-y-5">

          {/* ── Datos del evento ── */}
          <Seccion titulo="Datos del evento">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <Input label="Nombre del evento" value={evento.nombreEvento} onChange={e => setEvento(p => ({ ...p, nombreEvento: e.target.value }))} placeholder="Boda García, Concierto XYZ..." />
              </div>
              <div>
                <label className="block text-xs text-gray-400 mb-1">Tipo de evento <span className="text-red-400">*</span></label>
                <Combobox
                  value={evento.tipoEvento}
                  onChange={v => setEvento(p => ({ ...p, tipoEvento: v }))}
                  options={[{ value: "MUSICAL", label: "Musical" }, { value: "SOCIAL", label: "Social" }, { value: "EMPRESARIAL", label: "Empresarial" }, { value: "OTRO", label: "Otro" }]}
                  className="w-full bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                />
              </div>
              <div>
                <label className="block text-xs text-gray-400 mb-1">Tipo de servicio <span className="text-red-400">*</span></label>
                <Combobox
                  value={evento.tipoServicio}
                  onChange={v => setEvento(p => ({ ...p, tipoServicio: v }))}
                  options={[{ value: "", label: "— Selecciona —" }, { value: "RENTA", label: "Renta de Equipo" }, { value: "PRODUCCION_TECNICA", label: "Producción Técnica" }]}
                  className="w-full bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                />
              </div>
              <Input label="Fecha del evento" type="date" value={evento.fechaEvento} onChange={e => setEvento(p => ({ ...p, fechaEvento: e.target.value }))} />
              <div>
                <VenuePicker label="Lugar del evento" value={evento.lugarEvento} venueId={evento.venueId} onChange={(nombre, venueId) => setEvento(p => ({ ...p, lugarEvento: nombre, venueId }))} />
              </div>
              <Input label="Asistentes estimados" type="number" min="1" value={asistentesEstimados ?? ""} onChange={e => setAsistentesEstimados(e.target.value ? parseInt(e.target.value) : null)} placeholder="Número de invitados" />
              <div className="grid grid-cols-2 gap-2 col-span-1">
                <Input label="Hora inicio evento" type="time" value={evento.horaInicioEvento} onChange={e => setEvento(p => ({ ...p, horaInicioEvento: e.target.value }))} />
                <Input label="Hora fin evento" type="time" value={evento.horaFinEvento} onChange={e => setEvento(p => ({ ...p, horaFinEvento: e.target.value }))} />
              </div>
              <Input label="Horas de operación" type="number" min="1" value={evento.horasOperacion} onChange={e => setEvento(p => ({ ...p, horasOperacion: e.target.value }))} />
              <div className="grid grid-cols-2 gap-2 col-span-1">
                <Input label="Días equipo" type="number" min="1" value={evento.diasEquipo} onChange={e => setEvento(p => ({ ...p, diasEquipo: e.target.value }))} />
                <Input label="Días operación" type="number" min="1" value={evento.diasOperacion} onChange={e => setEvento(p => ({ ...p, diasOperacion: e.target.value }))} />
              </div>
            </div>
          </Seccion>

          {/* ── Sugerencia de equipo (derivada del descubrimiento) ── */}
          {(equiposInteres.categorias.length > 0 || equiposInteres.equipos.length > 0 || equiposInteres.extras.length > 0 || equiposInteres.productos.length > 0 || equiposInteres.paquetes.length > 0) && (() => {
            const catsSel = equiposInteres.categorias
              .map(id => categoriasList.find(c => c.id === id)?.nombre)
              .filter((n): n is string => !!n);
            const eqsSel = equiposInteres.equipos
              .map(id => equipos.find(e => e.id === id))
              .filter((e): e is Equipo => !!e);
            const extrasSel = equiposInteres.extras ?? [];
            const paqSel = equiposInteres.productos
              .map(p => productosCatalogo.find(pc => pc.id === p.id))
              .filter((p): p is typeof productosCatalogo[number] => !!p);
            const paqComSel = equiposInteres.paquetes
              .map(p => paquetesCatalogo.find(pc => pc.id === p.id))
              .filter((p): p is PaqueteCat => !!p);
            if (catsSel.length === 0 && eqsSel.length === 0 && extrasSel.length === 0 && paqSel.length === 0 && paqComSel.length === 0) return null;
            return (
              <details className="bg-[#0d0d0d] border border-[#B3985B]/30 rounded-xl group" open>
                <summary className="flex items-center gap-3 px-5 py-3 cursor-pointer select-none">
                  <span className="text-[#B3985B] text-xs font-semibold uppercase tracking-wider">Sugerencia de equipo</span>
                  <span className="text-gray-500 text-xs">Seleccionado en descubrimiento</span>
                  <span className="ml-auto text-gray-600 text-xs group-open:hidden">▶ ver</span>
                  <span className="ml-auto text-gray-600 text-xs hidden group-open:inline">▼ ocultar</span>
                </summary>
                {eqsSel.some(eq => !lineasEquipo.some(l => l.equipoId === eq.id)) && (
                  <div className="px-5 -mt-1 pb-2">
                    <button
                      onClick={agregarTodasSugerencias}
                      className="text-[11px] px-3 py-1 rounded-lg bg-[#B3985B] text-black font-semibold hover:bg-[#c9a96a] transition-colors"
                    >
                      + Agregar todos a la cotización
                    </button>
                  </div>
                )}
                <div className="px-5 pb-5 space-y-4">
                  {paqComSel.length > 0 && (
                    <div>
                      <p className="text-[#B3985B] text-[10px] font-bold uppercase tracking-wider mb-2 inline-flex items-center gap-1.5"><Sparkles strokeWidth={1.75} className="w-3.5 h-3.5" /> Paquetes seleccionados</p>
                      <div className="space-y-1.5">
                        {paqComSel.map(paq => {
                          const sel = equiposInteres.paquetes.find(p => p.id === paq.id);
                          const paqCant = sel?.cantidad && sel.cantidad > 0 ? sel.cantidad : 1;
                          const yaExpandido = paquetesExpandidos.includes(paq.id);
                          const numEq = paq.items.filter(it => it.tipo !== "PRODUCTO").length;
                          const numProd = paq.items.filter(it => it.tipo === "PRODUCTO").length;
                          return (
                            <div key={paq.id} className="flex items-start gap-2 text-sm">
                              <span className="flex-1 leading-snug text-gray-300 min-w-0">
                                <span className="font-medium">{paq.nombre}</span>
                                {paqCant > 1 && <span className="ml-1.5 text-[10px] text-[#B3985B] font-semibold bg-[#B3985B]/10 rounded px-1.5 py-0.5">{paqCant}×</span>}
                                <span className="block text-[10px] text-gray-500 mt-0.5">
                                  {[numEq ? `${numEq} equipo${numEq !== 1 ? "s" : ""}` : "", numProd ? `${numProd} producto${numProd !== 1 ? "s" : ""}` : "", paq.conceptos.length ? `${paq.conceptos.length} concepto${paq.conceptos.length !== 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ")}
                                </span>
                              </span>
                              {!yaExpandido ? (
                                <button
                                  onClick={() => expandirPaqueteDescubrimiento(paq)}
                                  className="shrink-0 text-[10px] px-2 py-0.5 rounded bg-[#B3985B]/15 text-[#B3985B] hover:bg-[#B3985B]/30 transition-colors leading-5"
                                >
                                  + Desglosar paquete
                                </button>
                              ) : (
                                <span className="shrink-0 text-[10px] text-green-500 px-1 leading-5">✓ desglosado</span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                      <p className="text-gray-700 text-[11px] mt-2">El paquete se desglosa en líneas individuales (equipos, productos y conceptos) que puedes ajustar libremente.</p>
                    </div>
                  )}
                  {paqSel.length > 0 && (
                    <div>
                      <p className="text-[#B3985B] text-[10px] font-bold uppercase tracking-wider mb-2 inline-flex items-center gap-1.5"><Package strokeWidth={1.75} className="w-3.5 h-3.5" /> Productos seleccionados</p>
                      <div className="space-y-1.5">
                        {paqSel.map(prod => {
                          const sel = equiposInteres.productos.find(p => p.id === prod.id);
                          const paqCant = sel?.cantidad && sel.cantidad > 0 ? sel.cantidad : 1;
                          const yaAgregado = paquetesAgregados.includes(prod.id);
                          return (
                            <div key={prod.id} className="flex items-start gap-2 text-sm">
                              <span className="flex-1 leading-snug text-gray-300 min-w-0">
                                <span className="font-medium">{prod.nombre}</span>
                                {paqCant > 1 && <span className="ml-1.5 text-[10px] text-[#B3985B] font-semibold bg-[#B3985B]/10 rounded px-1.5 py-0.5">{paqCant}×</span>}
                                <span className="block text-[10px] text-gray-500 mt-0.5">
                                  {prod.items.map(it => `${it.cantidad * paqCant}× ${it.equipo?.descripcion ?? ""}`).join(" · ")}
                                </span>
                              </span>
                              {!yaAgregado ? (
                                <button
                                  onClick={() => agregarPaqueteDescubrimiento(prod)}
                                  className="shrink-0 text-[10px] px-2 py-0.5 rounded bg-[#B3985B]/15 text-[#B3985B] hover:bg-[#B3985B]/30 transition-colors leading-5"
                                >
                                  + Agregar paquete
                                </button>
                              ) : (
                                <span className="shrink-0 text-[10px] text-green-500 px-1 leading-5">✓ agregado</span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                      <p className="text-gray-700 text-[11px] mt-2">El paquete se agrega como un solo concepto; sus equipos cuentan para la disponibilidad de inventario.</p>
                    </div>
                  )}
                  {catsSel.length > 0 && (
                    <div>
                      <p className="text-[#B3985B] text-[10px] font-bold uppercase tracking-wider mb-2">Categorías de interés</p>
                      <div className="flex flex-wrap gap-2">
                        {catsSel.map(nombre => (
                          <span key={nombre} className="text-sm text-gray-300 bg-[#111] border border-[#1e1e1e] rounded-full px-3 py-1">{nombre}</span>
                        ))}
                      </div>
                    </div>
                  )}
                  {eqsSel.length > 0 && (
                    <div>
                      <p className="text-[#B3985B] text-[10px] font-bold uppercase tracking-wider mb-2">Equipos específicos</p>
                      <div className="space-y-1.5">
                        {eqsSel.map(eq => {
                          const yaAgregado = lineasEquipo.some(l => l.equipoId === eq.id);
                          const cant = equiposInteres.cantidades[eq.id];
                          return (
                            <div key={eq.id} className="flex items-start gap-2 text-sm">
                              <span className="flex-1 leading-snug text-gray-300">
                                {getEquipoDisplayName(eq)}
                                {(eq.marca || eq.modelo) && <span className="ml-1 text-[10px] text-gray-500">{eq.descripcion}</span>}
                                {cant ? (
                                  <span className="ml-1.5 text-[10px] text-[#B3985B] font-semibold bg-[#B3985B]/10 rounded px-1.5 py-0.5">{cant} pz</span>
                                ) : (
                                  <span className="ml-1.5 text-[10px] text-gray-500 bg-[#1a1a1a] rounded px-1.5 py-0.5">sin cantidad</span>
                                )}
                              </span>
                              {!yaAgregado ? (
                                <button
                                  onClick={() => agregarEquipoDescubrimiento(eq, cant)}
                                  className="shrink-0 text-[10px] px-2 py-0.5 rounded bg-[#B3985B]/15 text-[#B3985B] hover:bg-[#B3985B]/30 transition-colors leading-5"
                                >
                                  + Agregar
                                </button>
                              ) : (
                                <span className="shrink-0 text-[10px] text-green-500 px-1 leading-5">✓</span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {extrasSel.length > 0 && (
                    <div>
                      <p className="text-[#B3985B] text-[10px] font-bold uppercase tracking-wider mb-2">Equipos a mano (define su precio)</p>
                      <div className="space-y-1.5">
                        {extrasSel.map(ex => {
                          const yaAgregado = extrasAgregados.includes(ex.id);
                          const precio = extrasPrecios[ex.id] ?? "";
                          const cant = ex.cantidad && ex.cantidad > 0 ? ex.cantidad : 1;
                          return (
                            <div key={ex.id} className="flex items-center gap-2 text-sm">
                              <span className="flex-1 leading-snug text-gray-300 min-w-0">
                                <span className="truncate">{ex.nombre}</span>
                                {ex.categoria && <span className="ml-1 text-[10px] text-gray-500">{ex.categoria}</span>}
                                <span className="ml-1.5 text-[10px] text-[#B3985B] font-semibold bg-[#B3985B]/10 rounded px-1.5 py-0.5">{cant} pz</span>
                              </span>
                              {!yaAgregado ? (
                                <>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <span className="text-gray-500 text-xs">$</span>
                                    <input
                                      type="number" min="0" inputMode="decimal"
                                      value={precio}
                                      onChange={e => setExtrasPrecios(p => ({ ...p, [ex.id]: e.target.value }))}
                                      onKeyDown={e => { if (e.key === "Enter") agregarExtraDescubrimiento(ex); }}
                                      placeholder="precio"
                                      className="w-20 bg-[#111] border border-[#2a2a2a] rounded px-2 py-0.5 text-white text-xs focus:outline-none focus:border-[#B3985B]"
                                    />
                                  </div>
                                  <button
                                    onClick={() => agregarExtraDescubrimiento(ex)}
                                    disabled={!(parseFloat(precio) > 0)}
                                    className="shrink-0 text-[10px] px-2 py-0.5 rounded bg-[#B3985B]/15 text-[#B3985B] hover:bg-[#B3985B]/30 disabled:opacity-40 disabled:cursor-not-allowed transition-colors leading-5"
                                  >
                                    + Agregar
                                  </button>
                                </>
                              ) : (
                                <span className="shrink-0 text-[10px] text-green-500 px-1 leading-5">✓ agregado</span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  <p className="text-gray-700 text-xs pt-3 border-t border-[#1a1a1a]">
                    Basado en lo seleccionado durante el descubrimiento. Los equipos con cantidad la traen desde ahí; los que dicen “sin cantidad” se agregan con 1 pieza para que la ajustes manualmente. Los equipos a mano se agregan como conceptos adicionales con el precio que definas.
                  </p>
                </div>
              </details>
            );
          })()}

          {(() => {
            const adsSel = adicionalesInteres
              .map(id => adicionalesCatalogo.find(a => a.id === id))
              .filter((a): a is typeof adicionalesCatalogo[number] => !!a && a.composicion.length > 0);
            if (adsSel.length === 0) return null;
            return (
              <details className="bg-[#0d0d0d] border border-[#B3985B]/30 rounded-xl group" open>
                <summary className="flex items-center gap-3 px-5 py-3 cursor-pointer select-none">
                  <span className="text-[#B3985B] text-xs font-semibold uppercase tracking-wider">Adicionales del descubrimiento</span>
                  <span className="text-gray-500 text-xs">El cliente los pidió</span>
                  <span className="ml-auto text-gray-600 text-xs group-open:hidden">▶ ver</span>
                  <span className="ml-auto text-gray-600 text-xs hidden group-open:inline">▼ ocultar</span>
                </summary>
                <div className="px-5 pb-5 space-y-3">
                  {adsSel.map(ad => {
                    const yaAgregado = adicionalesAgregados.includes(ad.id);
                    const opc = adicionalOpcSel[ad.id] || [];
                    const nombreRef = (c: { tipo: string; referenciaId: string }) =>
                      c.tipo === "producto"
                        ? (productosCatalogo.find(p => p.id === c.referenciaId)?.nombre ?? "Producto")
                        : (equipos.find(e => e.id === c.referenciaId)?.descripcion ?? "Equipo");
                    return (
                      <div key={ad.id} className="border border-[#1e1e1e] rounded-lg p-3">
                        <div className="flex items-start gap-2">
                          <span className="flex-1 text-sm font-medium text-gray-200">{ad.nombre}</span>
                          {!yaAgregado ? (
                            <button
                              onClick={() => agregarAdicionalDescubrimiento(ad)}
                              className="shrink-0 text-[10px] px-2 py-0.5 rounded bg-[#B3985B]/15 text-[#B3985B] hover:bg-[#B3985B]/30 transition-colors leading-5"
                            >
                              + Agregar a la cotización
                            </button>
                          ) : (
                            <span className="shrink-0 text-[10px] text-green-500 px-1 leading-5">✓ agregado</span>
                          )}
                        </div>
                        <div className="mt-2 space-y-1">
                          {ad.composicion.map((c, idx) => {
                            const marcada = c.obligatorio || opc.includes(idx);
                            return (
                              <label key={idx} className={`flex items-center gap-2 text-[11px] ${c.obligatorio ? "text-gray-400" : "text-gray-300 cursor-pointer"}`}>
                                <input
                                  type="checkbox"
                                  checked={marcada}
                                  disabled={c.obligatorio || yaAgregado}
                                  onChange={() => setAdicionalOpcSel(prev => {
                                    const cur = prev[ad.id] || [];
                                    return { ...prev, [ad.id]: cur.includes(idx) ? cur.filter(i => i !== idx) : [...cur, idx] };
                                  })}
                                  className="accent-[#B3985B]"
                                />
                                <span className="flex-1">{c.cantidad > 1 ? `${c.cantidad}× ` : ""}{nombreRef(c)}</span>
                                {!c.obligatorio && <span className="text-[9px] text-gray-600 uppercase">opcional</span>}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                  <p className="text-gray-700 text-[11px] pt-2 border-t border-[#1a1a1a]">
                    Los adicionales bajan sus equipos y productos como líneas normales de la cotización. Las opcionales solo se agregan si las marcas.
                  </p>
                </div>
              </details>
            );
          })()}

          {/* ── Equipos propios ── */}
          <Seccion titulo="Equipos propios" hint="aplican descuentos · precio editable por línea · ★ = precio especial del cliente">
            {/* Pestañas de la caja: equipo individual · producto armado · paquete comercial */}
            <div className="flex items-center gap-1.5 p-1 bg-[#0d0d0d] border border-[#1e1e1e] rounded-xl mb-4">
              <button
                type="button"
                onClick={() => setEquipoTab("individual")}
                className={`flex-1 px-3 py-2 rounded-lg text-xs font-medium transition-colors inline-flex items-center justify-center gap-1.5 ${
                  equipoTab === "individual" ? "bg-[#B3985B] text-black" : "text-gray-400 hover:text-white"
                }`}
              >
                <SlidersHorizontal strokeWidth={1.75} className="w-3.5 h-3.5" /> Equipo
              </button>
              {productosCatalogo.length > 0 && (
                <button
                  type="button"
                  onClick={() => setEquipoTab("producto")}
                  className={`flex-1 px-3 py-2 rounded-lg text-xs font-medium transition-colors inline-flex items-center justify-center gap-1.5 ${
                    equipoTab === "producto" ? "bg-[#B3985B] text-black" : "text-gray-400 hover:text-white"
                  }`}
                >
                  <Package strokeWidth={1.75} className="w-3.5 h-3.5" /> Producto
                </button>
              )}
              {paquetesCatalogo.length > 0 && (
                <button
                  type="button"
                  onClick={() => setEquipoTab("paquete")}
                  className={`flex-1 px-3 py-2 rounded-lg text-xs font-semibold transition-all inline-flex items-center justify-center gap-1.5 ${
                    equipoTab === "paquete"
                      ? "bg-gradient-to-r from-[#B3985B] to-[#d4b876] text-black shadow-lg shadow-[#B3985B]/25"
                      : "text-[#B3985B] bg-gradient-to-r from-[#B3985B]/15 to-[#B3985B]/5 ring-1 ring-[#B3985B]/40 hover:from-[#B3985B]/25"
                  }`}
                >
                  <Sparkles strokeWidth={1.75} className="w-3.5 h-3.5" /> Paquete
                </button>
              )}
            </div>

            {/* Selector — equipo individual */}
            {equipoTab === "individual" && (
            <div className="flex flex-col gap-2 mb-4 sm:flex-row sm:items-end">
              {/* Cascade selector */}
              <div className="flex-1 min-w-0">
                <p className="text-[10px] text-[#555] mb-1 px-1">Equipo</p>
                <SelectorEquipoCascada
                  value={selEq}
                  onChange={setSelEq}
                  grupos={equiposPorCategoria}
                  placeholder={loadingDisp ? "Cargando disponibilidad..." : "— Seleccionar equipo —"}
                  renderMeta={eq => {
                    const precio = preciosCliente[eq.id] ?? eq.precioRenta;
                    const d = dispEfectiva[eq.id];
                    let dispText: string;
                    let dispColor: string;
                    if (evento.fechaEvento && d !== undefined) {
                      if (d.disponible === 0) { dispText = "Sin disponibilidad"; dispColor = "#ef4444"; }
                      else if (d.disponible < d.total) { dispText = `${d.disponible} de ${d.total} disp.`; dispColor = "#f59e0b"; }
                      else { dispText = `${d.disponible} disponibles`; dispColor = "#22c55e"; }
                    } else if (loadingDisp) {
                      dispText = "Verificando..."; dispColor = "#555";
                    } else {
                      dispText = `${eq.cantidadTotal} en inventario`; dispColor = "#555";
                    }
                    return (
                      <>
                        <span className="text-gray-600">{precio > 0 ? formatCurrency(precio) : "INCLUYE"}</span>
                        <span style={{ color: dispColor }}>{dispText}</span>
                      </>
                    );
                  }}
                />
              </div>
              <div className="flex items-end gap-2">
                {/* Cantidad */}
                <div className="shrink-0">
                  <p className="text-[10px] text-[#555] mb-1 text-center">Cantidad</p>
                  <NumSelect value={selEqCant} onChange={setSelEqCant} max={50} className="w-20 py-2" />
                </div>

                {/* Días */}
                <div className="shrink-0">
                  <p className="text-[10px] text-[#555] mb-1 text-center">Días</p>
                  <NumSelect value={selEqDias} onChange={setSelEqDias} max={10} className="w-20 py-2" />
                </div>

                {/* Agregar */}
                <button
                  type="button"
                  onClick={agregarEquipo}
                  disabled={!selEq}
                  className="flex-1 px-3 py-2 rounded-lg bg-[#B3985B] text-black font-semibold text-sm disabled:opacity-40 hover:bg-[#c9a96a] transition-colors sm:flex-none"
                >
                  + Agregar
                </button>
              </div>
            </div>
            )}

            {/* Selector — producto armado */}
            {equipoTab === "producto" && (
            <div className="flex flex-col gap-2 mb-4 sm:flex-row sm:items-end">
              <div className="flex-1 min-w-0">
                <p className="text-[10px] text-[#555] mb-1 px-1">Producto armado</p>
                <CascadeCatalogSelect
                  value={selPaq}
                  onChange={setSelPaq}
                  grupos={productosPorCategoria}
                  placeholder="— Seleccionar producto —"
                  categoriaLabel="producto"
                />
              </div>
              <div className="flex items-end gap-2">
                <div className="shrink-0">
                  <p className="text-[10px] text-[#555] mb-1 text-center">Cantidad</p>
                  <NumSelect value={selPaqCant} onChange={setSelPaqCant} max={50} className="w-20 py-2" />
                </div>
                <div className="shrink-0">
                  <p className="text-[10px] text-[#555] mb-1 text-center">Días</p>
                  <NumSelect value={selEqDias} onChange={setSelEqDias} max={10} className="w-20 py-2" />
                </div>
                <button
                  type="button"
                  onClick={agregarPaqueteManual}
                  disabled={!selPaq}
                  className="flex-1 px-3 py-2 rounded-lg bg-[#B3985B] text-black font-semibold text-sm disabled:opacity-40 hover:bg-[#c9a96a] transition-colors sm:flex-none"
                >
                  + Agregar
                </button>
              </div>
            </div>
            )}

            {/* Selector — paquete comercial (se desglosa en líneas) */}
            {equipoTab === "paquete" && (
            <div className="flex flex-col gap-2 mb-4 sm:flex-row sm:items-end">
              <div className="flex-1 min-w-0">
                <p className="text-[10px] text-[#555] mb-1 px-1">Paquete comercial · se desglosa en líneas</p>
                <CascadeCatalogSelect
                  value={selPaqCom}
                  onChange={setSelPaqCom}
                  grupos={paquetesPorTipo}
                  placeholder="— Seleccionar paquete —"
                  categoriaLabel="paquete"
                />
              </div>
              <div className="flex items-end gap-2">
                <div className="shrink-0">
                  <p className="text-[10px] text-[#555] mb-1 text-center">Cantidad</p>
                  <NumSelect value={selPaqComCant} onChange={setSelPaqComCant} max={50} className="w-20 py-2" />
                </div>
                <button
                  type="button"
                  onClick={agregarPaqueteComercialManual}
                  disabled={!selPaqCom}
                  className="flex-1 px-3 py-2 rounded-lg bg-[#B3985B] text-black font-semibold text-sm disabled:opacity-40 hover:bg-[#c9a96a] transition-colors sm:flex-none"
                >
                  + Agregar
                </button>
              </div>
            </div>
            )}

            {(lineasEquipo.length === 0 && lineasPaquete.length === 0) ? (
              <p className="text-gray-600 text-sm text-center py-3">Sin equipos agregados</p>
            ) : (
              /* Subsecciones por categoría (equipos sueltos + paquetes armados) */
              (() => {
                const cats = Array.from(new Set([...lineasEquipo, ...lineasPaquete].map(l => l.categoria || "Sin categoría")));
                return cats.map(cat => {
                  const paqs = lineasPaquete.filter(l => (l.categoria || "Sin categoría") === cat);
                  const lins = lineasEquipo.filter(l => (l.categoria || "Sin categoría") === cat);
                  const subTotal = [...paqs, ...lins].reduce((s, l) => s + l.subtotal, 0);
                  return (
                    <div key={cat} className="mb-4 border border-[#222] rounded-lg overflow-hidden">
                      <div className="flex items-center justify-between bg-[#0d0d0d] px-3 py-2">
                        <span className="text-[10px] font-semibold text-[#B3985B] uppercase tracking-wider">{cat}</span>
                        <span className="text-xs text-gray-400">{formatCurrency(subTotal)}</span>
                      </div>
                      {/* Nota por categoría */}
                      <div className="flex items-center gap-2 px-3 py-1.5 bg-[#080808] border-b border-[#111]">
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#444" strokeWidth="2" className="shrink-0"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                        <input
                          type="text"
                          placeholder="Descripción de categoría (aparece en el PDF)…"
                          value={notasSecciones[cat] ?? ""}
                          onChange={e => {
                            const val = e.target.value;
                            setNotasSecciones(prev => {
                              const next = { ...prev };
                              if (val.trim()) next[cat] = val;
                              else delete next[cat];
                              return next;
                            });
                          }}
                          className="flex-1 bg-transparent text-xs text-[#6b7280] placeholder-[#333] focus:outline-none focus:text-[#B3985B]/80 transition-colors"
                        />
                        {notasSecciones[cat] && (
                          <button
                            onClick={() => setNotasSecciones(prev => { const n = { ...prev }; delete n[cat]; return n; })}
                            className="text-[#333] hover:text-red-500 transition-colors shrink-0"
                            title="Borrar nota"
                          >
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                          </button>
                        )}
                      </div>

                      {paqs.map(l => (
                        <div key={l.id} className="border-t border-[#111] px-3 py-2 bg-[#B3985B]/[0.04]">
                          <div className="flex flex-wrap items-center gap-2">
                            <div className="flex-1 min-w-0 basis-full sm:basis-auto">
                              <div className="flex items-center gap-1.5">
                                <Package strokeWidth={1.75} className="w-3.5 h-3.5 text-[#B3985B] shrink-0" />
                                <p className="text-white text-sm truncate">{l.nombre}</p>
                                <span className="text-[10px] px-1.5 py-0.5 bg-[#B3985B]/20 text-[#B3985B] rounded font-medium shrink-0">paquete</span>
                              </div>
                              {l.componentes.length > 0 && (
                                <p className="text-gray-500 text-[10px] truncate pl-5">
                                  {l.componentes.map(c => {
                                    const eq = equipos.find(e => e.id === c.equipoId);
                                    return `${c.cantidad * l.cantidad}× ${eq?.descripcion ?? "equipo"}`;
                                  }).join(" · ")}
                                </p>
                              )}
                            </div>
                            <NumSelect value={String(l.cantidad)} onChange={v => updatePaquete(l.id, "cantidad", parseInt(v) || 1)} max={50} className="w-14 py-1" title="Cantidad" />
                            <NumSelect value={String(l.dias)} onChange={v => updatePaquete(l.id, "dias", parseInt(v) || 1)} max={10} className="w-14 py-1" title="Días" />
                            <input
                              type="number"
                              value={l.precioUnitario}
                              min="0"
                              onChange={e => updatePaquete(l.id, "precioUnitario", parseFloat(e.target.value) || 0)}
                              className="w-24 bg-[#1a1a1a] border border-[#2a2a2a] rounded px-2 py-1 text-white text-sm text-right"
                              title="Precio unitario"
                            />
                            <span className="ml-auto w-24 text-right text-[#B3985B] text-sm font-medium shrink-0 sm:ml-0">{formatCurrency(l.subtotal)}</span>
                            <button
                              type="button"
                              onClick={() => removePaquete(l.id)}
                              className="text-gray-600 hover:text-red-400 text-lg leading-none shrink-0"
                              title="Quitar paquete"
                            >×</button>
                          </div>
                        </div>
                      ))}

                      {lins.map(l => {
                        const eqRef = equipos.find(e => e.id === l.equipoId);
                        const precioBase = eqRef?.precioRenta ?? 0;
                        const imagenUrl = eqRef?.imagenUrl ?? null;
                        const tienePrecioEspecial = preciosCliente[l.equipoId] != null;
                        const precioOriginalCliente = preciosClienteOriginal[l.equipoId] ?? null;
                        const esPrecioModificado = l.precioUnitario !== precioBase;
                        const esPrecioEspecialActivo = tienePrecioEspecial && l.precioUnitario === preciosCliente[l.equipoId];
                        const precioDifiere = l.precioUnitario !== (preciosCliente[l.equipoId] ?? precioBase);
                        return (
                        <>
                        {/* Badge de disponibilidad por línea */}
                        {(() => {
                          const d = dispMap[l.equipoId];
                          if (!evento.fechaEvento || !d) return null;
                          const totalEnCot = usoEnCotizacion[l.equipoId] ?? 0;
                          if (totalEnCot > d.total) {
                            return (
                              <div className="mx-3 mt-1 bg-red-900/20 border border-red-800/40 rounded-lg px-3 py-1.5 flex items-start gap-2">
                                <span className="text-red-400 text-xs font-semibold shrink-0 inline-flex items-center gap-1"><Ban strokeWidth={1.75} className="w-3.5 h-3.5" /> Sobrestock</span>
                                <span className="text-red-300 text-xs">
                                  Tienes {totalEnCot} unid. en esta cotización pero solo hay {d.total} en inventario.
                                  {d.comprometido > 0 && ` Comprometido en: ${d.eventos.map(e => e.ref).join(", ")}.`}
                                </span>
                              </div>
                            );
                          }
                          if (d.disponible < totalEnCot) {
                            return (
                              <div className="mx-3 mt-1 bg-yellow-900/20 border border-yellow-800/40 rounded-lg px-3 py-1.5 flex items-start gap-2">
                                <span className="text-yellow-400 text-xs font-semibold shrink-0 inline-flex items-center gap-1"><AlertTriangle strokeWidth={1.75} className="w-3.5 h-3.5" /> Stock comprometido</span>
                                <span className="text-yellow-300 text-xs">
                                  Quedan {d.disponible} disp. para {evento.fechaEvento}.
                                  {d.comprometido > 0 && ` En uso: ${d.eventos.map(e => e.ref).join(", ")}.`}
                                </span>
                              </div>
                            );
                          }
                          return null;
                        })()}
                        <div key={l.id} className="border-t border-[#111]">
                          <div className="flex flex-wrap items-center gap-2 px-3 py-2">
                            {imagenUrl ? (
                              <img src={imagenUrl} alt="" className="w-9 h-9 object-contain rounded bg-[#0a0a0a] p-0.5 shrink-0" />
                            ) : (
                              <span className="w-9 h-9 rounded bg-[#141414] shrink-0 flex items-center justify-center">
                                <Package className="w-4 h-4 text-gray-700" />
                              </span>
                            )}
                            <div className="flex-1 min-w-0 basis-full sm:basis-auto">
                              <div className="flex items-center gap-1.5">
                                <p className="text-white text-sm truncate">{[l.marca, l.modelo].filter(Boolean).join(" ") || l.descripcion}</p>
                                {esPrecioEspecialActivo && (
                                  <span
                                    title={precioOriginalCliente != null ? `Precio especial (lista original: ${formatCurrency(precioOriginalCliente)})` : "Precio especial de este cliente"}
                                    className="text-[10px] px-1.5 py-0.5 bg-[#B3985B]/20 text-[#B3985B] rounded font-medium shrink-0 cursor-help">
                                    ★ especial{precioOriginalCliente != null ? ` · lista ${formatCurrency(precioOriginalCliente)}` : ""}
                                  </span>
                                )}
                                {!esPrecioEspecialActivo && esPrecioModificado && (
                                  <span title="Precio modificado manualmente en esta cotización" className="text-[10px] px-1.5 py-0.5 bg-blue-900/30 text-blue-400 rounded font-medium shrink-0">editado</span>
                                )}
                              </div>
                              {([l.marca, l.modelo].filter(Boolean).join(" ") !== l.descripcion) && <p className="text-gray-500 text-xs">{l.descripcion}</p>}
                            </div>
                            <NumSelect value={l.cantidad} onChange={v => updateEquipo(l.id, "cantidad", parseFloat(v) || 1)} max={50} className="w-14 py-1" title="Cantidad" />
                            <NumSelect value={l.dias} onChange={v => updateEquipo(l.id, "dias", parseInt(v) || 1)} max={10} className="w-14 py-1" title="Días" />
                            <div className="flex flex-col items-end gap-0.5">
                              <input type="number" value={l.precioUnitario} min="0"
                                onChange={e => updateEquipo(l.id, "precioUnitario", parseFloat(e.target.value) || 0)}
                                className={`w-24 bg-[#1a1a1a] border rounded px-2 py-1 text-white text-sm text-right ${esPrecioEspecialActivo ? "border-[#B3985B]/50" : esPrecioModificado ? "border-blue-800" : "border-[#2a2a2a]"}`}
                                title="Precio unitario" />
                              {precioBase > 0 && l.precioUnitario !== precioBase && (
                                <span className="text-[10px] text-gray-600 line-through">{formatCurrency(precioBase)}</span>
                              )}
                            </div>
                            <span className="ml-auto w-24 text-right text-white text-sm font-medium shrink-0 sm:ml-0">{formatCurrency(l.subtotal)}</span>
                            {/* Botón guardar precio especial */}
                            {precioDifiere && (resolvedClienteId || clienteId || manualClienteId) && (
                              <button
                                onClick={() => guardarPrecioCliente(l)}
                                disabled={guardandoPrecio === l.id}
                                title="Guardar como precio especial de este cliente"
                                className="text-[10px] text-[#B3985B] hover:text-white border border-[#B3985B]/40 hover:border-[#B3985B] px-2 py-1 rounded transition-colors shrink-0 disabled:opacity-40"
                              >
                                {guardandoPrecio === l.id ? "..." : "★ guardar"}
                              </button>
                            )}
                            <button onClick={() => setSwapLineaId(l.id)} title="Sustituir por equivalente" className="text-gray-600 hover:text-[#B3985B] text-base leading-none shrink-0">⇄</button>
                            <button onClick={() => setLineasEquipo(p => p.filter(x => x.id !== l.id))} className="text-gray-600 hover:text-red-400 text-lg leading-none shrink-0">×</button>
                          </div>
                          <ConceptoNotaEditor
                            value={l.notas}
                            onChange={v => setLineasEquipo(p => p.map(x => x.id === l.id ? { ...x, notas: v } : x))}
                          />
                        </div>
                        </>
                        );
                      })}

                    </div>
                  );
                });
              })()
            )}

            <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <button
                  onClick={() => setShowNuevoEqPropioModal(p => !p)}
                  className="text-xs text-[#B3985B] hover:text-white transition-colors flex items-center gap-1"
                >
                  <span className="text-base leading-none">+</span>
                  <span>Registrar equipo nuevo</span>
                </button>
                <button
                  onClick={() => recargarCatalogos()}
                  className="text-[10px] text-[#555] hover:text-[#B3985B] transition-colors"
                  title="Recargar equipos, productos y paquetes del catálogo"
                >
                  ↻ Recargar catálogo
                </button>
              </div>
              <a href="/catalogo/equipos" target="_blank" className="text-[10px] text-[#555] hover:text-[#B3985B] transition-colors">
                → Ir al catálogo de equipos
              </a>
            </div>
          </Seccion>

          {/* Panel: registrar nuevo equipo propio rápido */}
          {showNuevoEqPropioModal && (
            <div className="mb-4 bg-[#0a0a0a] border border-[#B3985B]/40 rounded-xl p-4">
              <p className="text-[#B3985B] text-xs font-semibold uppercase tracking-wider mb-1">Registrar equipo en inventario</p>
              <p className="text-[#555] text-[10px] mb-3">Se guardará en el Inventario Maestro automáticamente</p>
              <div className="flex gap-2 mb-3">
                {(["PROPIO", "EXTERNO"] as const).map(t => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setNuevoEqPropioForm(p => ({ ...p, tipo: t }))}
                    className={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-colors border ${nuevoEqPropioForm.tipo === t ? "bg-[#B3985B] text-black border-[#B3985B]" : "bg-[#1a1a1a] text-gray-400 border-[#333] hover:text-white"}`}
                  >
                    {t === "PROPIO" ? "Equipo propio" : "Proveedor externo"}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
                <input
                  value={nuevoEqPropioForm.marca}
                  onChange={e => {
                    const marca = e.target.value;
                    setNuevoEqPropioForm(p => ({
                      ...p,
                      marca,
                      descripcion: p.descripcion && nuevoEqPropioDescEditado ? p.descripcion : `${marca} ${p.modelo}`.trim(),
                    }));
                  }}
                  placeholder="Marca *"
                  className="bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                />
                <input
                  value={nuevoEqPropioForm.modelo}
                  onChange={e => {
                    const modelo = e.target.value;
                    setNuevoEqPropioForm(p => ({
                      ...p,
                      modelo,
                      descripcion: p.descripcion && nuevoEqPropioDescEditado ? p.descripcion : `${p.marca} ${modelo}`.trim(),
                    }));
                  }}
                  placeholder="Modelo"
                  className="bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                />
                <div className="sm:col-span-2">
                  <input
                    value={nuevoEqPropioForm.descripcion}
                    onChange={e => {
                      setNuevoEqPropioForm(p => ({ ...p, descripcion: e.target.value }));
                      setNuevoEqPropioDescEditado(true);
                    }}
                    placeholder="Nombre / Descripción *"
                    className="w-full bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                  />
                </div>
                <input
                  type="number"
                  min="0"
                  value={nuevoEqPropioForm.precioRenta}
                  onChange={e => setNuevoEqPropioForm(p => ({ ...p, precioRenta: e.target.value }))}
                  placeholder={nuevoEqPropioForm.tipo === "EXTERNO" ? "Precio público (MXN) *" : "Precio de renta (MXN) *"}
                  className="bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                />
                <select
                  value={nuevoEqPropioForm.categoriaId}
                  onChange={e => setNuevoEqPropioForm(p => ({ ...p, categoriaId: e.target.value }))}
                  className="bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                >
                  <option value="">Categoría (opcional)</option>
                  {categoriasList.map(c => (
                    <option key={c.id} value={c.id}>{c.nombre}</option>
                  ))}
                </select>
                {nuevoEqPropioForm.tipo === "EXTERNO" && (
                  <>
                    <input
                      type="number"
                      min="0"
                      value={nuevoEqPropioForm.costoProveedor}
                      onChange={e => setNuevoEqPropioForm(p => ({ ...p, costoProveedor: e.target.value }))}
                      placeholder="Costo del proveedor (MXN)"
                      className="bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                    />
                    <input
                      type="number"
                      min="1"
                      value={nuevoEqPropioForm.cantidadTotal}
                      onChange={e => setNuevoEqPropioForm(p => ({ ...p, cantidadTotal: e.target.value }))}
                      placeholder="Cantidad en catálogo"
                      className="bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                    />
                    <div className="sm:col-span-2">
                      <Combobox
                        value={nuevoEqPropioForm.proveedorId}
                        onChange={v => setNuevoEqPropioForm(p => ({ ...p, proveedorId: v }))}
                        options={[{ value: "", label: "— Proveedor (opcional)" }, ...proveedores.map(p => ({ value: p.id, label: p.nombre }))]}
                        className="w-full bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                      />
                    </div>
                  </>
                )}
              </div>
              <div className="flex gap-2">
                <button
                  onClick={crearEquipoPropio}
                  disabled={guardandoEqPropio || !nuevoEqPropioForm.marca.trim() || !nuevoEqPropioForm.descripcion.trim() || !nuevoEqPropioForm.precioRenta}
                  className="flex-1 px-3 py-2 rounded-lg bg-[#B3985B] text-black font-semibold text-sm disabled:opacity-40"
                >
                  {guardandoEqPropio ? "Registrando..." : "Registrar equipo"}
                </button>
                <button
                  onClick={() => { setShowNuevoEqPropioModal(false); setNuevoEqPropioForm({ tipo: "PROPIO", marca: "", modelo: "", descripcion: "", precioRenta: "", categoriaId: "", costoProveedor: "", proveedorId: "", cantidadTotal: "1" }); setNuevoEqPropioDescEditado(false); }}
                  className="px-3 py-2 rounded-lg border border-[#333] text-gray-400 text-sm hover:text-white"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}

          {/* ── Equipos de terceros ── */}
          <Seccion titulo="Equipos de terceros" hint="sin descuento por volumen · costo de proveedor afecta viabilidad">
            {/* ── Panel: confirmar disponibilidad con proveedor ── */}
            {showConfirmDisp && (() => {
              // Agrupar líneas externas por proveedor
              const grupos: Record<string, { proveedor: { id: string; nombre: string; telefono: string | null } | null; lineas: LineaExterno[] }> = {};
              for (const l of lineasExterno) {
                const key = l.proveedorId ?? "__sin_proveedor__";
                if (!grupos[key]) {
                  const prov = l.proveedorId ? proveedores.find(p => p.id === l.proveedorId) ?? null : null;
                  grupos[key] = { proveedor: prov, lineas: [] };
                }
                grupos[key].lineas.push(l);
              }
              const fechaEvento = evento.fechaEvento ? new Date(evento.fechaEvento + "T12:00:00").toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "fecha por confirmar";
              return (
                <div className="mb-4 bg-[#0a0a0a] border border-[#B3985B]/30 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-[#B3985B] text-xs font-semibold uppercase tracking-wider">Confirmar disponibilidad con proveedores</p>
                    <button onClick={() => setShowConfirmDisp(false)} className="text-gray-600 hover:text-white text-xs transition-colors">Cerrar</button>
                  </div>
                  {Object.entries(grupos).map(([key, grupo]) => {
                    const listaEquipos = grupo.lineas.map(l => {
                      const eq = [l.marca, l.modelo].filter(Boolean).join(" ");
                      return `• ${l.descripcion}${eq ? ` (${eq})` : ""} — ${l.cantidad} u x ${l.dias} día${l.dias > 1 ? "s" : ""}`;
                    }).join("\n");
                    const msg = `Hola ${grupo.proveedor?.nombre.split(" ")[0] ?? ""}! 👋\n\nNecesito confirmar disponibilidad de equipos para un evento:\n📅 ${fechaEvento}${evento.nombreEvento ? `\n🎪 ${evento.nombreEvento}` : ""}\n\nEquipos requeridos:\n${listaEquipos}\n\n¿Están disponibles para esa fecha? 🙏`;
                    const tel = grupo.proveedor?.telefono?.replace(/\D/g, "").replace(/^(?!52)/, "52") ?? "";
                    const waUrl = tel ? `https://wa.me/${tel}?text=${encodeURIComponent(msg)}` : null;
                    return (
                      <div key={key} className="flex items-start gap-3 bg-[#111] border border-[#1e1e1e] rounded-lg p-3">
                        <div className="flex-1 min-w-0">
                          <p className="text-white text-sm font-medium">{grupo.proveedor?.nombre ?? <span className="text-gray-500 italic">Sin proveedor asignado</span>}</p>
                          <ul className="mt-1 space-y-0.5">
                            {grupo.lineas.map(l => (
                              <li key={l.id} className="text-xs text-gray-400">{l.descripcion}{[l.marca, l.modelo].filter(Boolean).length ? <span className="text-gray-600"> · {[l.marca, l.modelo].filter(Boolean).join(" ")}</span> : null} — <span className="text-gray-300">{l.cantidad} u × {l.dias} día{l.dias > 1 ? "s" : ""}</span></li>
                            ))}
                          </ul>
                        </div>
                        {waUrl ? (
                          <a href={waUrl} target="_blank" rel="noopener noreferrer"
                            className="shrink-0 flex items-center gap-1.5 text-xs text-green-400 border border-green-800/40 bg-green-900/20 hover:bg-green-900/30 px-3 py-1.5 rounded-lg transition-colors font-medium">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>
                            Enviar WA
                          </a>
                        ) : (
                          <span className="shrink-0 text-[10px] text-yellow-600 border border-yellow-800/30 px-2 py-1.5 rounded-lg">Sin teléfono</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })()}
            {/* Modal: registrar nuevo equipo proveedor */}
            {showNuevoEqModal && (
              <div className="mb-4 bg-[#0a0a0a] border border-[#B3985B]/40 rounded-xl p-4">
                <p className="text-[#B3985B] text-xs font-semibold uppercase tracking-wider mb-3">Registrar nuevo equipo {listaTercero === "premium" ? "premium" : "de proveedor"}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
                  <div className="sm:col-span-2">
                    <input value={nuevoEqForm.descripcion} onChange={e => setNuevoEqForm(p => ({ ...p, descripcion: e.target.value }))}
                      placeholder="Descripción del equipo *"
                      className="w-full bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]" />
                  </div>
                  <input value={nuevoEqForm.marca} onChange={e => setNuevoEqForm(p => ({ ...p, marca: e.target.value }))}
                    placeholder="Marca / modelo"
                    className="bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]" />
                  <Combobox
                    value={nuevoEqForm.categoriaId}
                    onChange={v => setNuevoEqForm(p => ({ ...p, categoriaId: v }))}
                    options={[{ value: "", label: "— Categoría *" }, ...categoriasList.map(c => ({ value: c.id, label: c.nombre }))]}
                    className="w-full bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                  />
                  <input type="number" min="0" value={nuevoEqForm.precioRenta} onChange={e => setNuevoEqForm(p => ({ ...p, precioRenta: e.target.value }))}
                    placeholder="Precio al cliente"
                    className="bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]" />
                  <input type="number" min="0" value={nuevoEqForm.costoProveedor} onChange={e => setNuevoEqForm(p => ({ ...p, costoProveedor: e.target.value }))}
                    placeholder="Costo del proveedor"
                    className="bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]" />
                  <input type="number" min="1" value={nuevoEqForm.cantidadTotal} onChange={e => setNuevoEqForm(p => ({ ...p, cantidadTotal: e.target.value }))}
                    placeholder="Cantidad en catálogo"
                    className="bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]" />
                  <div className="sm:col-span-2">
                    <Combobox
                      value={nuevoEqForm.proveedorId}
                      onChange={v => setNuevoEqForm(p => ({ ...p, proveedorId: v }))}
                      options={[{ value: "", label: "— Proveedor (opcional)" }, ...proveedores.map(p => ({ value: p.id, label: p.nombre }))]}
                      className="w-full bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                    />
                  </div>
                </div>
                <div className="flex gap-2">
                  <button onClick={crearEquipoProveedor} disabled={guardandoEq || !nuevoEqForm.descripcion || !nuevoEqForm.categoriaId}
                    className="flex-1 px-3 py-2 rounded-lg bg-[#B3985B] text-black font-semibold text-sm disabled:opacity-40">
                    {guardandoEq ? "Guardando..." : "Guardar en catálogo y agregar"}
                  </button>
                  <button onClick={() => setShowNuevoEqModal(false)} className="px-3 py-2 rounded-lg border border-[#333] text-gray-400 text-sm hover:text-white">
                    Cancelar
                  </button>
                </div>
              </div>
            )}

            <div className="flex gap-1 mb-3">
              {(["externos", "premium"] as const).map(l => (
                <button key={l} onClick={() => { setListaTercero(l); setSelExt(""); }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    listaTercero === l
                      ? l === "premium" ? "bg-purple-900/30 text-purple-300 border border-purple-700/50" : "bg-blue-900/30 text-blue-300 border border-blue-700/50"
                      : "text-gray-500 border border-[#222] hover:text-white"
                  }`}>
                  {l === "premium"
                    ? `Premium (${equiposPremiumPorCategoria.reduce((s, [, eqs]) => s + eqs.length, 0)})`
                    : `Terceros (${equiposExternosPorCategoria.reduce((s, [, eqs]) => s + eqs.length, 0)})`}
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-2 mb-4 sm:flex-row sm:items-end">
              <div className="flex-1 min-w-0">
                <p className="text-[10px] text-[#555] mb-1 px-1">Equipo del catálogo</p>
                <SelectorEquipoCascada
                  value={selExt}
                  onChange={setSelExt}
                  grupos={listaTercero === "premium" ? equiposPremiumPorCategoria : equiposExternosPorCategoria}
                  placeholder={listaTercero === "premium" ? "— Seleccionar equipo premium —" : "— Seleccionar equipo de tercero —"}
                  renderMeta={eq => (
                    <>
                      <span className="text-gray-600">cliente {formatCurrency(preciosCliente[eq.id] ?? eq.precioRenta)}</span>
                      <span className="text-[#555]">costo {formatCurrency(eq.costoProveedor ?? 0)}</span>
                    </>
                  )}
                />
              </div>
              <div className="flex items-end gap-2">
                <div className="shrink-0">
                  <p className="text-[10px] text-[#555] mb-1 text-center">Cantidad</p>
                  <NumSelect value={selExtCant} onChange={setSelExtCant} max={50} className="w-20 py-2" />
                </div>
                <div className="shrink-0">
                  <p className="text-[10px] text-[#555] mb-1 text-center">Días</p>
                  <NumSelect value={selExtDias} onChange={setSelExtDias} max={10} className="w-20 py-2" />
                </div>
                <button onClick={agregarExterno} disabled={!selExt} className="flex-1 px-3 py-2 rounded-lg bg-[#333] text-white font-semibold text-sm disabled:opacity-40 hover:bg-[#444] sm:flex-none">+ Agregar</button>
              </div>
            </div>

            {lineasExterno.length === 0 ? (
              <p className="text-gray-600 text-sm text-center py-2">Sin equipos de terceros</p>
            ) : (
              <div className="border border-[#222] rounded-lg overflow-hidden">
                {lineasExterno.map(l => {
                  const eqRef = equipos.find(e => e.id === l.equipoId);
                  const precioBase = eqRef?.precioRenta ?? 0;
                  const especial = preciosCliente[l.equipoId];
                  const esPrecioEspecialActivo = especial != null && l.precioUnitario === especial;
                  const esPrecioModificado = l.precioUnitario !== precioBase;
                  const precioDifiere = l.precioUnitario !== (especial ?? precioBase);
                  const precioOriginalCliente = preciosClienteOriginal[l.equipoId] ?? null;
                  return (
                  <div key={l.id} className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-[#111] last:border-0">
                    <MiniaturaLinea src={eqRef?.imagenUrl} size={28} />
                    <div className="w-full min-w-0 sm:w-auto sm:flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="text-white text-sm truncate">{[l.marca, l.modelo].filter(Boolean).join(" ") || l.descripcion}</p>
                        {l.categoria && <span className="shrink-0 text-[10px] px-1.5 py-0.5 bg-[#1e1e1e] text-[#6b7280] rounded" title="En el PDF aparece dentro de esta categoría">{l.categoria}</span>}
                        {esPrecioEspecialActivo && (
                          <span
                            title={precioOriginalCliente != null ? `Precio especial (lista original: ${formatCurrency(precioOriginalCliente)})` : "Precio especial de este cliente"}
                            className="text-[10px] px-1.5 py-0.5 bg-[#B3985B]/20 text-[#B3985B] rounded font-medium shrink-0 cursor-help">
                            ★ especial{precioOriginalCliente != null ? ` · lista ${formatCurrency(precioOriginalCliente)}` : ""}
                          </span>
                        )}
                        {!esPrecioEspecialActivo && esPrecioModificado && (
                          <span title="Precio modificado manualmente en esta cotización" className="text-[10px] px-1.5 py-0.5 bg-blue-900/30 text-blue-400 rounded font-medium shrink-0">editado</span>
                        )}
                      </div>
                      {(l.marca || l.modelo) && <p className="text-gray-500 text-xs">{l.descripcion}</p>}
                      <p className="text-[#555] text-[10px]">Costo proveedor: {formatCurrency(l.costoProveedor)}/u · Total costo: {formatCurrency(l.costoTotal)}</p>
                    </div>
                    <NumSelect value={l.cantidad} onChange={v => updateExterno(l.id, "cantidad", parseFloat(v) || 1)} max={50} className="w-14 py-1" title="Cantidad" />
                    <NumSelect value={l.dias} onChange={v => updateExterno(l.id, "dias", parseInt(v) || 1)} max={10} className="w-14 py-1" title="Días" />
                    <input type="number" value={l.precioUnitario} min="0" onChange={e => updateExterno(l.id, "precioUnitario", parseFloat(e.target.value) || 0)} className={`w-22 bg-[#1a1a1a] border rounded px-2 py-1 text-white text-sm text-right ${esPrecioEspecialActivo ? "border-[#B3985B]/50" : esPrecioModificado ? "border-blue-800" : "border-[#2a2a2a]"}`} title="Precio al cliente" />
                    <span className="ml-auto w-22 text-right text-white text-sm font-medium shrink-0 sm:ml-0">{formatCurrency(l.subtotal)}</span>
                    {precioDifiere && (resolvedClienteId || clienteId || manualClienteId) && (
                      <button
                        onClick={() => guardarPrecioCliente(l)}
                        disabled={guardandoPrecio === l.id}
                        title="Guardar como precio especial de este cliente"
                        className="text-[10px] text-[#B3985B] hover:text-white border border-[#B3985B]/40 hover:border-[#B3985B] px-2 py-1 rounded transition-colors shrink-0 disabled:opacity-40"
                      >
                        {guardandoPrecio === l.id ? "..." : "★ guardar"}
                      </button>
                    )}
                    <button onClick={() => setLineasExterno(p => p.filter(x => x.id !== l.id))} className="text-gray-600 hover:text-red-400 text-lg leading-none shrink-0">×</button>
                  </div>
                  );
                })}
                <div className="flex justify-between px-3 py-2 bg-[#0d0d0d] border-t border-[#222]">
                  <span className="text-xs text-gray-500">Subtotal terceros (sin descuento)</span>
                  <span className="text-sm font-medium text-white">{formatCurrency(resumen.subtotalExternos)}</span>
                </div>
              </div>
            )}

            <div className="mt-3 pt-3 border-t border-[#1a1a1a] flex items-center justify-between gap-3 flex-wrap">
              <button onClick={() => { setShowNuevoEqModal(p => !p); }}
                className="text-xs text-[#B3985B] hover:text-white transition-colors flex items-center gap-1.5">
                <span className="text-base leading-none">+</span>
                <span>Registrar nuevo equipo de proveedor en catálogo</span>
              </button>
              {lineasExterno.length > 0 && (
                <button
                  onClick={() => setShowConfirmDisp(v => !v)}
                  className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border transition-colors ${showConfirmDisp ? "text-green-400 border-green-700/50 bg-green-900/20" : "text-green-500 border-green-800/40 hover:bg-green-900/20"}`}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>
                  Confirmar disponibilidad con proveedor
                </button>
              )}
            </div>
          </Seccion>

          {/* ── Adicionales / conceptos ocasionales ── */}
          <Seccion titulo="Adicionales" hint="conceptos únicos · sin descuento · no se registran en catálogo">
            <div className="flex flex-col gap-2 mb-3 sm:flex-row sm:flex-wrap sm:items-end">
              <div className="flex-1 sm:min-w-48">
                <p className="text-[10px] text-[#555] mb-1 px-1">Descripción</p>
                <input value={selOcDesc} onChange={e => setSelOcDesc(e.target.value)}
                  onKeyDown={e => { if (e.key === "Enter") agregarOcasional(); }}
                  placeholder="Nombre del concepto u equipo..."
                  className="w-full bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]" />
              </div>
              <div className="flex items-end gap-2">
                <div className="flex-1 sm:flex-none">
                  <p className="text-[10px] text-[#555] mb-1 text-center">Precio</p>
                  <input type="number" min="0" value={selOcPrecio} onChange={e => setSelOcPrecio(e.target.value)}
                    placeholder="0"
                    className="w-full sm:w-28 bg-[#1a1a1a] border border-[#333] rounded-lg px-2 py-2 text-white text-sm text-right focus:outline-none focus:border-[#B3985B]" />
                </div>
                <div className="shrink-0">
                  <p className="text-[10px] text-[#555] mb-1 text-center">Cant</p>
                  <NumSelect value={selOcCant} onChange={setSelOcCant} max={50} className="w-16 py-2" />
                </div>
                <div className="shrink-0">
                  <p className="text-[10px] text-[#555] mb-1 text-center">Días</p>
                  <NumSelect value={selOcDias} onChange={setSelOcDias} max={10} className="w-16 py-2" />
                </div>
              </div>
              <button onClick={agregarOcasional} disabled={!selOcDesc.trim() || !selOcPrecio}
                className="w-full px-3 py-2 rounded-lg bg-[#333] text-white font-semibold text-sm disabled:opacity-40 hover:bg-[#444] sm:w-auto">
                + Agregar
              </button>
            </div>
            {lineasOcasional.length === 0 ? (
              <p className="text-gray-600 text-sm text-center py-2">Sin adicionales</p>
            ) : (
              <div className="border border-[#222] rounded-lg overflow-hidden">
                {lineasOcasional.map(l => (
                  <div key={l.id} className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-[#111] last:border-0">
                    <input value={l.descripcion}
                      onChange={e => { const d = e.target.value; setLineasOcasional(pr => pr.map(x => x.id === l.id ? { ...x, descripcion: d } : x)); }}
                      title="Descripción"
                      className="w-full min-w-0 bg-transparent border border-transparent hover:border-[#2a2a2a] focus:border-[#B3985B] rounded px-1 py-1 text-white text-sm focus:outline-none sm:w-auto sm:flex-1" />
                    <NumSelect value={l.cantidad} onChange={v => { const c = parseFloat(v) || 1; setLineasOcasional(pr => pr.map(x => x.id === l.id ? { ...x, cantidad: c, subtotal: x.precioUnitario * c * x.dias } : x)); }} max={50} className="w-14 py-1" title="Cantidad" />
                    <NumSelect value={l.dias} onChange={v => { const d = parseInt(v) || 1; setLineasOcasional(pr => pr.map(x => x.id === l.id ? { ...x, dias: d, subtotal: x.precioUnitario * x.cantidad * d } : x)); }} max={10} className="w-14 py-1" title="Días" />
                    <input type="number" min="0" value={l.precioUnitario}
                      onChange={e => { const p = parseFloat(e.target.value) || 0; setLineasOcasional(pr => pr.map(x => x.id === l.id ? { ...x, precioUnitario: p, subtotal: p * x.cantidad * x.dias } : x)); }}
                      title="Precio unitario"
                      className="w-22 bg-[#1a1a1a] border border-[#2a2a2a] rounded px-2 py-1 text-white text-sm text-right focus:outline-none focus:border-[#B3985B]" />
                    <span className="ml-auto w-22 text-right text-white text-sm font-medium shrink-0 sm:ml-0">{formatCurrency(l.subtotal)}</span>
                    <button onClick={() => setLineasOcasional(p => p.filter(x => x.id !== l.id))} className="text-gray-600 hover:text-red-400 text-lg leading-none shrink-0">×</button>
                  </div>
                ))}
                <div className="flex justify-between px-3 py-2 bg-[#0d0d0d] border-t border-[#222]">
                  <span className="text-xs text-gray-500">Subtotal adicionales</span>
                  <span className="text-sm font-medium text-white">{formatCurrency(resumen.subtotalOcasionales)}</span>
                </div>
              </div>
            )}
          </Seccion>

          {/* ── Accesorios (catálogo primera clase) ── */}
          {accesoriosCatalogo.length > 0 && (
          <Seccion titulo="Accesorios" hint="del catálogo · precio precargado editable · sin descuento">
            <div className="flex flex-col gap-2 mb-3 sm:flex-row sm:flex-wrap sm:items-end">
              <div className="flex-1 sm:min-w-48">
                <p className="text-[10px] text-[#555] mb-1 px-1">Accesorio</p>
                <select
                  value={selAcc}
                  onChange={e => {
                    const id = e.target.value;
                    setSelAcc(id);
                    const acc = accesoriosCatalogo.find(a => a.id === id);
                    setSelAccPrecio(acc ? String(acc.precioRenta ?? 0) : "");
                  }}
                  className="w-full bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                >
                  <option value="">— Elige un accesorio —</option>
                  {accesoriosCatalogo.map(a => (
                    <option key={a.id} value={a.id}>
                      {[a.nombre, a.marca, a.modelo].filter(Boolean).join(" · ")}{a.categoria ? ` — ${a.categoria.nombre}` : ""}{a.precioRenta ? ` · ${formatCurrency(a.precioRenta)}` : " · sin precio"}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-end gap-2">
                <div className="flex-1 sm:flex-none">
                  <p className="text-[10px] text-[#555] mb-1 text-center">Precio</p>
                  <input type="number" min="0" value={selAccPrecio} onChange={e => setSelAccPrecio(e.target.value)}
                    placeholder="0"
                    className="w-full sm:w-28 bg-[#1a1a1a] border border-[#333] rounded-lg px-2 py-2 text-white text-sm text-right focus:outline-none focus:border-[#B3985B]" />
                </div>
                <div className="shrink-0">
                  <p className="text-[10px] text-[#555] mb-1 text-center">Cant</p>
                  <NumSelect value={selAccCant} onChange={setSelAccCant} max={50} className="w-16 py-2" />
                </div>
                <div className="shrink-0">
                  <p className="text-[10px] text-[#555] mb-1 text-center">Días</p>
                  <NumSelect value={selAccDias} onChange={setSelAccDias} max={10} className="w-16 py-2" />
                </div>
              </div>
              <button onClick={agregarAccesorio} disabled={!selAcc}
                className="w-full px-3 py-2 rounded-lg bg-[#333] text-white font-semibold text-sm disabled:opacity-40 hover:bg-[#444] sm:w-auto">
                + Agregar
              </button>
            </div>
            <p className="text-[11px] text-gray-600">Los accesorios se agregan como conceptos de la cotización. El precio es del contexto: edítalo aquí sin afectar el catálogo.</p>
          </Seccion>
          )}

          <Seccion titulo="Operación técnica" hint="sin descuento · tarifas por día y tipo de operación">
            {/* Zona selector + técnicos */}
            <div className="flex items-center gap-2 mb-4 flex-wrap">
              <span className="text-xs text-gray-500">Zona del evento:</span>
              {(["LOCAL", "BAJIO", "NACIONAL"] as const).map(z => (
                <button
                  key={z}
                  type="button"
                  onClick={() => { setZonaEvento(z); if (z === "LOCAL") setNumTecnicosZona(0); }}
                  className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${zonaEvento === z ? "bg-[#B3985B] border-[#B3985B] text-black" : "border-[#333] text-gray-400 hover:border-[#B3985B] hover:text-[#B3985B]"}`}
                >
                  {z === "LOCAL" ? "Local" : z === "BAJIO" ? "Bajío +$500" : "Nacional +$800"}
                </button>
              ))}
              {zonaEvento !== "LOCAL" && (
                <>
                  <span className="text-xs text-gray-500 ml-1">·</span>
                  <span className="text-xs text-gray-500">Técnicos:</span>
                  <input
                    type="number" min="0" max="50" value={numTecnicosZona || ""}
                    onChange={e => setNumTecnicosZona(parseInt(e.target.value) || 0)}
                    placeholder="0"
                    className="w-14 bg-[#1a1a1a] border border-[#333] rounded px-2 py-1 text-white text-sm text-center focus:outline-none focus:border-[#B3985B]"
                  />
                  {numTecnicosZona > 0 && (
                    <span className="text-xs text-[#B3985B]">= +{resumen.bonusZonaTotal.toLocaleString("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 })}</span>
                  )}
                </>
              )}
            </div>
            {rolesSugeridos.length > 0 && (
              <div className="mb-4 bg-[#0d0d0d] border border-[#B3985B]/30 rounded-xl p-4">
                <p className="text-[#B3985B] text-[10px] font-bold uppercase tracking-wider mb-1 inline-flex items-center gap-1.5">
                  <Sparkles strokeWidth={1.75} className="w-3.5 h-3.5" /> Técnicos sugeridos
                </p>
                <p className="text-gray-500 text-xs mb-3">Según el equipo seleccionado. Antes de armar las jornadas, estos son los roles que probablemente necesites (sin cantidades — tú las defines).</p>
                <div className="flex flex-wrap gap-2">
                  {rolesSugeridos.map(rol => {
                    const disc = rol.disciplina ?? "";
                    const color = DISCIPLINA_COLORS[disc] ?? "#9ca3af";
                    const yaAgregado = lineasOp.some(l => l.rolTecnicoId === rol.id);
                    return (
                      <button
                        key={rol.id}
                        type="button"
                        onClick={() => agregarRolSugerido(rol)}
                        disabled={yaAgregado}
                        title={yaAgregado ? "Ya agregado a operación técnica" : "Agregar a operación técnica"}
                        className="group flex items-center gap-2 text-sm bg-[#111] border border-[#1e1e1e] rounded-full pl-2.5 pr-3 py-1 hover:border-[#B3985B]/50 disabled:opacity-50 disabled:cursor-default transition-colors"
                      >
                        <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                        <span className="text-gray-200">{rol.nombre}</span>
                        <span className="text-[9px] uppercase tracking-wider" style={{ color }}>{DISCIPLINA_LABELS[disc] ?? disc}</span>
                        <span className="text-[11px] text-gray-500 group-hover:text-[#B3985B]">{yaAgregado ? "✓" : "+"}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <p className="text-xs text-gray-500 mb-3">Define cada día de trabajo por fecha y tipo de operación (montaje, operación del evento, desmontaje). Puedes registrar desde un solo día hasta múltiples jornadas agregando días.</p>
            {jornadasPlan.map((jornada, ji) => {
              const pending = pendingSlots[jornada.id] ?? { rolId: "", nivel: "AAA", jornada: "CORTA", cantidad: "1" };
              const pendingRol = roles.find(r => r.id === pending.rolId);
              const pendingTarifa = pendingRol ? getRolTarifa(pendingRol, pending.nivel, pending.jornada) : 0;
              return (
                <div key={jornada.id} className="mb-4 bg-[#0d0d0d] border border-[#222] rounded-xl p-4">
                  {/* Header de la jornada */}
                  <div className="flex items-center gap-2 mb-3 flex-wrap">
                    <input
                      type="date"
                      value={jornada.fecha}
                      onChange={e => setJornadasPlan(p => p.map((j, i) => i === ji ? { ...j, fecha: e.target.value } : j))}
                      className="bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-1.5 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                    />
                    <select
                      value={jornada.tipo}
                      onChange={e => setJornadasPlan(p => p.map((j, i) => i === ji ? { ...j, tipo: e.target.value } : j))}
                      className="bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-1.5 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                    >
                      <option value="MONTAJE">Montaje</option>
                      <option value="OPERACION">Operación del evento</option>
                      <option value="DESMONTAJE">Desmontaje</option>
                      <option value="OTRO">Otro</option>
                    </select>
                    <button
                      onClick={() => setJornadasPlan(p => p.filter((_, i) => i !== ji))}
                      className="ml-auto text-gray-600 hover:text-red-400 text-sm transition-colors"
                    >
                      × Quitar día
                    </button>
                  </div>

                  {/* Lista de técnicos ya agregados */}
                  {jornada.slots.length > 0 && (
                    <div className="mb-3 border border-[#1a1a1a] rounded-lg overflow-hidden">
                      {jornada.slots.map((slot, si) => {
                        const slotRol = roles.find(r => r.id === slot.rolId);
                        const porJornada = !slotRol || rolUsaJornada(slotRol.tipoPago);
                        return (
                        <div key={slot.id} className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-[#111] last:border-0">
                          <div className="w-full min-w-0 sm:w-auto sm:flex-1">
                            <p className="text-white text-sm truncate">{slot.rolNombre || "(sin rol)"}</p>
                          </div>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#222] text-gray-400 shrink-0">
                            {porJornada ? (JORNADA_ROL_LABELS[slot.jornada] ?? slot.jornada) : slot.nivel}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="text-[10px] text-gray-500">×</span>
                            <input
                              type="number" min="1" max="20"
                              value={slot.cantidad === 0 ? "" : slot.cantidad}
                              onChange={e => setJornadasPlan(p => p.map((j, i) => i !== ji ? j : {
                                ...j, slots: j.slots.map((s, k) => k !== si ? s : { ...s, cantidad: parseInt(e.target.value) || 1 })
                              }))}
                              className="w-10 bg-[#1a1a1a] border border-[#333] rounded px-1 py-1 text-white text-xs text-center focus:outline-none focus:border-[#B3985B]"
                            />
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="text-[10px] text-gray-500">$</span>
                            <input
                              type="number" min="0"
                              value={slot.tarifa === 0 ? "" : slot.tarifa}
                              onChange={e => setJornadasPlan(p => p.map((j, i) => i !== ji ? j : {
                                ...j, slots: j.slots.map((s, k) => k !== si ? s : { ...s, tarifa: parseFloat(e.target.value) || 0 })
                              }))}
                              placeholder="0"
                              className="w-20 bg-[#1a1a1a] border border-[#333] rounded px-2 py-1 text-white text-xs text-right focus:outline-none focus:border-[#B3985B]"
                            />
                          </div>
                          <span className="ml-auto text-white text-xs font-semibold w-20 text-right shrink-0 sm:ml-0">
                            {formatCurrency(slot.tarifa * slot.cantidad)}
                          </span>
                          <button
                            onClick={() => setJornadasPlan(p => p.map((j, i) => i !== ji ? j : {
                              ...j, slots: j.slots.filter((_, k) => k !== si)
                            }))}
                            className="text-gray-600 hover:text-red-400 text-lg leading-none shrink-0"
                          >×</button>
                        </div>
                        );
                      })}
                      <div className="flex justify-between px-3 py-2 bg-[#0a0a0a] border-t border-[#222]">
                        <span className="text-[10px] text-gray-500">Subtotal día</span>
                        <span className="text-xs font-semibold text-white">{formatCurrency(jornada.slots.reduce((s, sl) => s + sl.tarifa * sl.cantidad, 0))}</span>
                      </div>
                    </div>
                  )}

                  {/* Selector para agregar técnico — igual que sección de equipos */}
                  <div className="flex flex-col gap-2 border-t border-[#1a1a1a] pt-3 sm:flex-row sm:flex-wrap sm:items-end">
                    <div className="flex-1 sm:min-w-[160px]">
                      <p className="text-[10px] text-[#555] mb-1 px-1">Rol técnico</p>
                      <select
                        value={pending.rolId}
                        onChange={e => setPendingSlots(p => ({ ...p, [jornada.id]: { ...pending, rolId: e.target.value } }))}
                        className="w-full bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                      >
                        <option value="">— Seleccionar rol —</option>
                        {agruparRolesTecnicos(roles.filter(r => r.nombre !== "DJ")).map(s => (
                          <optgroup key={s.disciplina ?? "SIN"} label={s.label}>
                            {s.roles.map(r => (
                              <option key={r.id} value={r.id}>{r.nombre}</option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </div>
                    <div className="flex items-end gap-2">
                    {pendingRol && rolUsaNivel(pendingRol.tipoPago) && (
                      <div className="shrink-0">
                        <p className="text-[10px] text-[#555] mb-1 text-center">Nivel</p>
                        <select
                          value={pending.nivel}
                          onChange={e => setPendingSlots(p => ({ ...p, [jornada.id]: { ...pending, nivel: e.target.value } }))}
                          className="w-20 bg-[#1a1a1a] border border-[#333] rounded-lg px-2 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                        >
                          {NIVELES_ROL.map(n => <option key={n} value={n}>{n}</option>)}
                        </select>
                      </div>
                    )}
                    {pendingRol && rolUsaJornada(pendingRol.tipoPago) && (
                      <div className="shrink-0">
                        <p className="text-[10px] text-[#555] mb-1 text-center">Jornada</p>
                        <select
                          value={pending.jornada}
                          onChange={e => setPendingSlots(p => ({ ...p, [jornada.id]: { ...pending, jornada: e.target.value } }))}
                          className="w-28 bg-[#1a1a1a] border border-[#333] rounded-lg px-2 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                        >
                          {JORNADAS_ROL.map(j => <option key={j} value={j}>{JORNADA_ROL_LABELS[j]}</option>)}
                        </select>
                      </div>
                    )}
                    <div className="shrink-0">
                      <p className="text-[10px] text-[#555] mb-1 text-center">Cant.</p>
                      <NumSelect value={pending.cantidad} onChange={v => setPendingSlots(p => ({ ...p, [jornada.id]: { ...pending, cantidad: v } }))} max={50} className="w-16 py-2" />
                    </div>
                    {pendingTarifa > 0 && (
                      <div className="self-end pb-2 min-w-0">
                        <span className="text-xs text-[#B3985B] whitespace-nowrap">{formatCurrency(pendingTarifa)}/técnico</span>
                      </div>
                    )}
                    <button
                      disabled={!pending.rolId}
                      onClick={() => {
                        if (!pendingRol) return;
                        const tarifa = getRolTarifa(pendingRol, pending.nivel, pending.jornada);
                        setJornadasPlan(prev => prev.map(j => j.id !== jornada.id ? j : {
                          ...j,
                          slots: [...j.slots, {
                            id: uid(), rolId: pendingRol.id, rolNombre: pendingRol.nombre,
                            cantidad: parseInt(pending.cantidad) || 1,
                            nivel: nivelEfectivo(pendingRol.tipoPago, pending.nivel), jornada: pending.jornada, tarifa,
                          }],
                        }));
                        setPendingSlots(prev => ({ ...prev, [jornada.id]: { rolId: "", nivel: "AAA", jornada: "CORTA", cantidad: "1" } }));
                      }}
                      className="flex-1 px-3 py-2 rounded-lg bg-[#333] text-white font-semibold text-sm disabled:opacity-40 hover:bg-[#444] self-end sm:flex-none"
                    >+ Agregar</button>
                    </div>
                  </div>
                </div>
              );
            })}

            <button
              onClick={() => setJornadasPlan(p => [...p, { id: uid(), fecha: evento.fechaEvento || "", tipo: "OPERACION", slots: [] }])}
              className="w-full py-2 border border-dashed border-[#333] hover:border-[#B3985B] rounded-xl text-gray-500 hover:text-[#B3985B] text-sm transition-colors"
            >
              + Agregar día
            </button>

            {resumen.bonusZonaTotal > 0 && (
              <div className="mt-3 flex items-center justify-between px-3 py-2.5 bg-[#B3985B]/10 border border-[#B3985B]/20 rounded-xl">
                <div>
                  <span className="text-[#B3985B] text-sm font-medium">Extra de zona {zonaEvento === "BAJIO" ? "Bajío" : "Nacional"}</span>
                  <span className="text-gray-500 text-xs ml-2">{numTecnicosZona} técnico{numTecnicosZona !== 1 ? "s" : ""} × {resumen.zonaBonus.toLocaleString("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 })}</span>
                </div>
                <span className="text-white font-semibold text-sm">{resumen.bonusZonaTotal.toLocaleString("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 })}</span>
              </div>
            )}

            {/* Operadores sueltos (ej. los que crea el asistente): editables aquí para
                que sean visibles en la sección, no sólo en el desglose. */}
            {lineasOp.length > 0 && (
              <div className="mt-3 border border-[#222] rounded-lg overflow-hidden">
                <p className="text-[10px] uppercase tracking-wider text-[#666] px-3 pt-2">Operadores agregados</p>
                {lineasOp.map(l => (
                  <div key={l.id} className="flex items-center gap-2 px-3 py-2 border-b border-[#1a1a1a] last:border-0 flex-wrap">
                    <span className="text-white text-sm flex-1 min-w-[140px] truncate">{l.descripcion}</span>
                    <div className="flex items-center gap-1">
                      <input type="number" min="1" value={l.cantidad}
                        onChange={e => { const c = parseFloat(e.target.value) || 1; setLineasOp(prev => prev.map(x => x.id !== l.id ? x : { ...x, cantidad: c, subtotal: c * x.precioUnitario * x.dias })); }}
                        className="w-14 bg-[#1a1a1a] border border-[#333] rounded-lg px-2 py-1 text-white text-sm focus:outline-none text-center" />
                      <span className="text-gray-600 text-xs">×</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="text-gray-600 text-xs">$</span>
                      <input type="number" min="0" value={l.precioUnitario}
                        onChange={e => { const p = parseFloat(e.target.value) || 0; setLineasOp(prev => prev.map(x => x.id !== l.id ? x : { ...x, precioUnitario: p, subtotal: p * x.cantidad * x.dias })); }}
                        className="w-24 bg-[#1a1a1a] border border-[#B3985B]/50 rounded-lg px-2 py-1 text-white text-sm focus:outline-none focus:border-[#B3985B] text-right" />
                    </div>
                    <div className="flex items-center gap-3 ml-auto">
                      <span className="text-white text-sm font-medium">{formatCurrency(l.subtotal)}</span>
                      <button onClick={() => setLineasOp(p => p.filter(x => x.id !== l.id))} className="text-gray-600 hover:text-red-400 text-lg leading-none">×</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Seccion>

          {/* ── Servicio de DJ ── */}
          <Seccion titulo="Servicio de DJ" hint="cobro por hora · sin descuento">
            {(() => {
              const djRol = roles.find(r => r.nombre === "DJ");
              const djTarifaDefault = djRol ? tarifaRol(djRol, selDJNivel, "CORTA") : 0;
              const djTarifaDisplay = parseFloat(selDJTarifa) || djTarifaDefault;
              return (
                <div className="flex gap-2 mb-3 flex-wrap">
                  <Combobox
                    value={selDJNivel}
                    onChange={v => { setSelDJNivel(v); setSelDJTarifa(""); }}
                    options={[{ value: "AAA", label: "AAA" }, { value: "AA", label: "AA" }, { value: "A", label: "A" }]}
                    className="w-24 bg-[#1a1a1a] border border-[#333] rounded-lg px-2 py-2 text-white text-sm focus:outline-none"
                  />
                  <div className="flex items-center gap-1">
                    <input type="number" min="1" value={selDJHoras} onChange={e => setSelDJHoras(e.target.value)} className="w-20 bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none" placeholder="Horas" />
                    <span className="text-gray-600 text-xs">hrs</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="text-gray-600 text-xs">$</span>
                    <input type="number" min="0" value={selDJTarifa !== "" ? selDJTarifa : djTarifaDefault || ""}
                      onChange={e => setSelDJTarifa(e.target.value)}
                      className="w-28 bg-[#1a1a1a] border border-[#B3985B]/50 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                      placeholder={String(djTarifaDefault)} />
                    <span className="text-gray-600 text-xs">/hr</span>
                  </div>
                  <div className="w-full flex items-center text-gray-500 text-sm sm:w-auto sm:flex-1">
                    Total: {formatCurrency(djTarifaDisplay * (parseFloat(selDJHoras) || 0))}
                  </div>
                  <button onClick={agregarDJ} disabled={!djRol} className="w-full px-3 py-2 rounded-lg bg-[#B3985B] text-black font-semibold text-sm disabled:opacity-40 sm:w-auto">+ Agregar</button>
                </div>
              );
            })()}
            {lineasDJ.length === 0 ? <p className="text-gray-600 text-sm text-center py-2">Sin DJ agregado</p> : lineasDJ.map(l => (
              <div key={l.id} className="flex items-center gap-2 py-2 border-b border-[#1a1a1a] flex-wrap">
                <p className="text-white text-sm w-16">DJ {l.nivel}</p>
                <div className="flex items-center gap-1">
                  <input type="number" min="1" value={l.horas}
                    onChange={e => setLineasDJ(prev => prev.map(x => x.id !== l.id ? x : { ...x, horas: parseFloat(e.target.value) || 1, subtotal: (parseFloat(e.target.value) || 1) * x.tarifa }))}
                    className="w-16 bg-[#1a1a1a] border border-[#333] rounded-lg px-2 py-1 text-white text-sm focus:outline-none text-center" />
                  <span className="text-gray-600 text-xs">hrs</span>
                </div>
                <div className="flex items-center gap-1">
                  <span className="text-gray-600 text-xs">$</span>
                  <input type="number" min="0" value={l.tarifa}
                    onChange={e => setLineasDJ(prev => prev.map(x => x.id !== l.id ? x : { ...x, tarifa: parseFloat(e.target.value) || 0, subtotal: (parseFloat(e.target.value) || 0) * x.horas }))}
                    className="w-24 bg-[#1a1a1a] border border-[#B3985B]/50 rounded-lg px-2 py-1 text-white text-sm focus:outline-none focus:border-[#B3985B] text-right" />
                  <span className="text-gray-600 text-xs">/hr</span>
                </div>
                <div className="flex items-center gap-3 ml-auto">
                  <span className="text-white text-sm font-medium">{formatCurrency(l.subtotal)}</span>
                  <button onClick={() => setLineasDJ(p => p.filter(x => x.id !== l.id))} className="text-gray-600 hover:text-red-400 text-lg leading-none">×</button>
                </div>
              </div>
            ))}
          </Seccion>

          {/* ── Logística ── */}
          <Seccion titulo="Logística" hint="sin descuento">
            {/* Cuadro de viáticos: de aquí sale la cantidad de comidas y el número que
                el proyecto vuelve a calcular con los técnicos que queden asignados. */}
            <div className="mb-4 rounded-lg border border-[#222] bg-[#0d0d0d] px-3 py-3">
              <div className="flex flex-wrap items-end gap-4">
                <div className="flex flex-col gap-1">
                  <span className="text-[10px] uppercase tracking-wider text-[#666]">Personas que van al evento</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      value={personasViaticosManual !== "" ? personasViaticosManual : String(personasCalculadas)}
                      onChange={e => setPersonasViaticosManual(e.target.value)}
                      className="w-20 bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                    />
                    {personasViaticosManual !== "" && parseInt(personasViaticosManual) !== personasCalculadas && (
                      <button
                        onClick={() => setPersonasViaticosManual("")}
                        className="text-[11px] text-[#B3985B] hover:text-white transition-colors"
                      >
                        volver a {personasCalculadas}
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-[10px] uppercase tracking-wider text-[#666]">Comidas por persona al día</span>
                  <NumSelect value={comidasPorDia} onChange={setComidasPorDia} max={5} className="w-16 py-2" title="Comidas por día" />
                </div>
                <p className="text-[11px] text-gray-500 flex-1 min-w-[180px]">
                  {personasCalculadas > 0
                    ? `Salen ${personasCalculadas} de los puestos cotizados. Ajusta el número si va más o menos gente.`
                    : "Agrega los puestos de operación técnica y el número se calcula solo."}
                </p>
              </div>
            </div>
            {([
              { tipo: "COMIDA" as const, label: "Comida", conceptos: CONCEPTOS_COMIDA, icon: Utensils as LucideIcon },
              { tipo: "TRANSPORTE" as const, label: "Transporte", conceptos: CONCEPTOS_TRANSPORTE, icon: Bus as LucideIcon },
              { tipo: "HOSPEDAJE" as const, label: "Hospedaje", conceptos: CONCEPTOS_HOSPEDAJE, icon: BedDouble as LucideIcon },
            ]).map(({ tipo, label, conceptos, icon: Icon }) => {
              const lineas = lineasLog.filter(l => l.tipo === tipo);
              const subtotal = lineas.reduce((s, l) => s + l.subtotal, 0);
              return (
                <div key={tipo} className="mb-4 last:mb-0">
                  <p className="text-xs font-semibold text-[#888] mb-2 uppercase tracking-wider inline-flex items-center gap-1.5"><Icon strokeWidth={1.75} className="w-3.5 h-3.5" /> {label}</p>
                  <div className="flex flex-col gap-2 mb-2 sm:flex-row sm:flex-wrap sm:items-end">
                    <div className="flex-1 sm:min-w-[160px]">
                      <Combobox
                        value={logConcepto[tipo]}
                        onChange={v => {
                          const precio = conceptos.find(c => c.label === v)?.precio ?? 0;
                          setLogConcepto(p => ({ ...p, [tipo]: v }));
                          setLogPrecio(p => ({ ...p, [tipo]: String(precio) }));
                        }}
                        options={conceptos.map(c => ({ value: c.label, label: c.label }))}
                        className="w-full bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
                      />
                    </div>
                    <div className="flex items-end gap-2">
                      <div className="flex flex-1 flex-col gap-1 sm:flex-none">
                        <span className="text-[10px] uppercase tracking-wider text-[#666]">Precio</span>
                        <input type="number" value={logPrecio[tipo]} onChange={e => setLogPrecio(p => ({ ...p, [tipo]: e.target.value }))} placeholder="$" className="w-full sm:w-24 bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]" />
                      </div>
                      <div className="flex shrink-0 flex-col gap-1">
                        <span className="text-[10px] uppercase tracking-wider text-[#666]">Cantidad</span>
                        {tipo === "COMIDA" ? (
                          <span
                            title={`${personasViaticos} personas × ${comidasPorDia} comida(s) al día`}
                            className="w-16 py-2 px-3 rounded-lg border border-[#2a2a2a] bg-[#111] text-center text-sm text-gray-400"
                          >
                            {logCant.COMIDA}
                          </span>
                        ) : (
                          <NumSelect value={logCant[tipo]} onChange={v => setLogCant(p => ({ ...p, [tipo]: v }))} max={50} className="w-16 py-2" title="Cantidad" />
                        )}
                      </div>
                      <div className="flex shrink-0 flex-col gap-1">
                        <span className="text-[10px] uppercase tracking-wider text-[#666]">Días</span>
                        <NumSelect value={logDias[tipo]} onChange={v => setLogDias(p => ({ ...p, [tipo]: v }))} max={10} className="w-16 py-2" title="Días" />
                      </div>
                    </div>
                    <button onClick={() => {
                      const precio = parseFloat(logPrecio[tipo]) || 0;
                      const cant = parseFloat(logCant[tipo]) || 1;
                      const dias = parseInt(logDias[tipo]) || 1;
                      setLineasLog(prev => [...prev, { id: uid(), tipo, concepto: logConcepto[tipo], precioUnitario: precio, cantidad: cant, dias, subtotal: precio * cant * dias }]);
                      // La cantidad de comidas la manda el cuadro de viáticos: no se reinicia.
                      if (tipo !== "COMIDA") setLogCant(p => ({ ...p, [tipo]: "1" }));
                      setLogDias(p => ({ ...p, [tipo]: "1" }));
                    }} className="w-full px-3 py-2 rounded-lg bg-[#333] text-white font-semibold text-sm hover:bg-[#444] sm:w-auto">+ Agregar</button>
                  </div>
                  {lineas.length > 0 && (
                    <div className="border border-[#222] rounded-lg overflow-hidden">
                      {lineas.map(l => (
                        <div key={l.id} className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-[#111] last:border-0">
                          <div className="w-full min-w-0 sm:w-auto sm:flex-1">
                            <p className="text-white text-sm truncate">{l.concepto}</p>
                            <p className="text-gray-500 text-xs">
                              {l.tipo === "COMIDA"
                                ? `${personasViaticos} personas × ${comidasPorDia} al día × ${l.dias} día(s) · ${formatCurrency(l.precioUnitario)}/comida`
                                : `×${l.cantidad} · ${l.dias} día(s) · ${formatCurrency(l.precioUnitario)}/u`}
                            </p>
                          </div>
                          <input type="number" value={l.precioUnitario} onChange={e => {
                            const p = parseFloat(e.target.value) || 0;
                            setLineasLog(pr => pr.map(x => x.id === l.id ? { ...x, precioUnitario: p, subtotal: p * x.cantidad * x.dias } : x));
                          }} className="w-20 bg-[#1a1a1a] border border-[#2a2a2a] rounded px-2 py-1 text-white text-xs text-right focus:outline-none" />
                          {l.tipo === "COMIDA" ? (
                            <span className="w-14 py-1 text-center text-xs text-gray-500 border border-[#2a2a2a] rounded bg-[#111]">{l.cantidad}</span>
                          ) : (
                            <NumSelect value={l.cantidad} onChange={v => { const c = parseFloat(v) || 1; setLineasLog(pr => pr.map(x => x.id === l.id ? { ...x, cantidad: c, subtotal: x.precioUnitario * c * x.dias } : x)); }} max={50} className="w-14 py-1" />
                          )}
                          <NumSelect value={l.dias} onChange={v => { const d = parseInt(v) || 1; setLineasLog(pr => pr.map(x => x.id === l.id ? { ...x, dias: d, subtotal: x.precioUnitario * x.cantidad * d } : x)); }} max={10} className="w-14 py-1" />
                          <span className="ml-auto w-20 text-right text-white text-sm font-medium shrink-0 sm:ml-0">{formatCurrency(l.subtotal)}</span>
                          <button onClick={() => setLineasLog(p => p.filter(x => x.id !== l.id))} className="text-gray-600 hover:text-red-400 text-lg leading-none shrink-0">×</button>
                        </div>
                      ))}
                      {lineas.length > 1 && (
                        <div className="flex justify-between px-3 py-1.5 bg-[#0d0d0d] border-t border-[#222]">
                          <span className="text-xs text-gray-500">Subtotal {label.toLowerCase()}</span>
                          <span className="text-xs font-medium text-white">{formatCurrency(subtotal)}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </Seccion>

          {/* ── Patrocinio ── */}
          <Seccion titulo="Venta o patrocinio" hint="un patrocinio no es un descuento: su valor se reporta aparte">
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => setPatroModalidad(null)}
                  className={`text-xs px-3 py-1.5 rounded-lg border transition-colors ${!esPatro ? "bg-[#B3985B] border-[#B3985B] text-black font-semibold" : "border-[#333] text-gray-400 hover:text-white"}`}>
                  Venta normal
                </button>
                {MODALIDADES_PATROCINIO.map((m) => (
                  <button key={m}
                    onClick={() => {
                      setPatroModalidad(m);
                      // Un patrocinio reemplaza a los descuentos: se apagan para que no queden guardados.
                      setVolumenManualToggle(true); setVolumenActivo(false);
                      setB2bManualToggle(true); setB2bActivo(false);
                      setManualActivo(false); setPagoAnticipadoActivo(false);
                    }}
                    className={`text-xs px-3 py-1.5 rounded-lg border transition-colors ${patroModalidad === m ? "bg-[#B3985B] border-[#B3985B] text-black font-semibold" : "border-[#333] text-gray-400 hover:text-white"}`}>
                    {MODALIDAD_PATROCINIO_LABEL[m]}
                  </button>
                ))}
              </div>
              {patroModalidad && (
                <div className="space-y-2">
                  <p className="text-xs text-gray-500">{MODALIDAD_PATROCINIO_HINT[patroModalidad]}</p>
                  <textarea value={patroContra} onChange={e => setPatroContra(e.target.value)}
                    rows={2} placeholder="¿Qué recibe Mainstage a cambio? (logo, contenido, menciones, acceso…)"
                    className="w-full bg-[#1a1a1a] border border-[#333] rounded-lg px-2 py-1.5 text-white text-xs focus:outline-none focus:border-[#B3985B] resize-none" />
                  {patroModalidad === "INTERCAMBIO" && (
                    <div className="flex items-center gap-2">
                      <label className="text-xs text-gray-500 shrink-0">Valor estimado de lo que recibimos:</label>
                      <input type="number" min="0" step="100" value={patroValorRecibido}
                        onChange={e => setPatroValorRecibido(e.target.value)} placeholder="0"
                        className="w-32 bg-[#1a1a1a] border border-[#333] rounded-lg px-2 py-1.5 text-white text-sm text-right focus:outline-none focus:border-[#B3985B]" />
                    </div>
                  )}
                  <div className="flex justify-between text-sm font-medium border-t border-[#222] pt-2">
                    <span className="text-white">Valor patrocinado</span>
                    <span className="text-[#B3985B] font-bold">{formatCurrency(resumen.montoPatrocinio)}</span>
                  </div>
                  <p className="text-[10px] text-gray-600">
                    {resumen.total > 0
                      ? `Se cobra ${formatCurrency(resumen.total)} de operación y logística.`
                      : "No se cobra nada: no se genera cuenta por cobrar."}
                  </p>
                </div>
              )}
            </div>
          </Seccion>

          {/* ── Descuentos ── */}
          <Seccion titulo="Descuentos" hint="sobre subtotal de equipos Mainstage">
            <div className="space-y-3">
              {esPatro && (
                <div className="text-xs text-gray-500 bg-[#111] border border-[#222] rounded-lg px-3 py-2">
                  Con patrocinio no aplican descuentos: el equipo y los paquetes ya van en $0.
                </div>
              )}
              {!esPatro && (<>
              {/* Aviso si hay descuentos legacy preservados */}
              {(dMultidiaPreservado > 0 || dEspecialPreservado > 0 || dPatrocinioPreservado > 0 || dFijoPreservado > 0) && (
                <div className="text-[10px] text-amber-600/70 bg-amber-900/10 border border-amber-900/20 rounded-lg px-3 py-2">
                  Cotización anterior: descuentos históricos preservados (multidía {formatPct(dMultidiaPreservado)}{dEspecialPreservado > 0 ? `, especial ${formatPct(dEspecialPreservado)}` : ""}{dPatrocinioPreservado > 0 ? `, patrocinio ${formatPct(dPatrocinioPreservado)}` : ""}{dFijoPreservado > 0 ? `, fijo ${formatCurrency(dFijoPreservado)}` : ""})
                </div>
              )}

              {/* 1. Descuento por volumen */}
              <div className="flex items-start gap-3">
                <button
                  onClick={() => { setVolumenManualToggle(true); setVolumenActivo(v => !v); }}
                  className={`flex items-center gap-2 w-48 shrink-0 text-sm font-medium transition-colors ${volumenActivo ? "text-[#B3985B]" : "text-gray-600 hover:text-gray-400"}`}>
                  <span className={`w-8 h-4 rounded-full flex items-center px-0.5 transition-colors ${volumenActivo ? "bg-[#B3985B]" : "bg-[#333]"}`}>
                    <span className={`w-3 h-3 rounded-full bg-white transition-transform ${volumenActivo ? "translate-x-4" : "translate-x-0"}`} />
                  </span>
                  Descuento por volumen
                </button>
                {volumenActivo ? (
                  <div className="flex-1 flex items-center justify-between">
                    <span className="text-white text-sm font-semibold">Auto · {cfgPctVolumen}%</span>
                    <span className="text-red-400 text-sm">-{formatCurrency(resumen.montoVolumen)}</span>
                  </div>
                ) : (
                  <span className="text-gray-700 text-xs flex-1 italic self-center">
                    {resumen.debeAutoVolumen ? "Activa automáticamente — desactivado manualmente" : `Auto · ${cfgPctVolumen}% · activo si equipos > ${formatCurrency(cfgUmbralVolumen)}`}
                  </span>
                )}
              </div>

              {/* 2. Descuento B2B */}
              <div className="flex items-start gap-3">
                <button
                  onClick={() => { setB2bManualToggle(true); setB2bActivo(v => !v); }}
                  className={`flex items-center gap-2 w-48 shrink-0 text-sm font-medium transition-colors ${b2bActivo ? "text-[#B3985B]" : "text-gray-600 hover:text-gray-400"}`}>
                  <span className={`w-8 h-4 rounded-full flex items-center px-0.5 transition-colors ${b2bActivo ? "bg-[#B3985B]" : "bg-[#333]"}`}>
                    <span className={`w-3 h-3 rounded-full bg-white transition-transform ${b2bActivo ? "translate-x-4" : "translate-x-0"}`} />
                  </span>
                  Descuento B2B
                </button>
                {b2bActivo ? (
                  <div className="flex-1 flex items-center justify-between">
                    <span className="text-white text-sm font-semibold">Auto · {cfgPctB2b}%</span>
                    <span className="text-red-400 text-sm">-{formatCurrency(resumen.montoB2b)}</span>
                  </div>
                ) : (
                  <span className="text-gray-700 text-xs flex-1 italic self-center">Auto · {cfgPctB2b}% · activo si cliente es B2B</span>
                )}
              </div>

              {/* 3. Descuento manual */}
              <div className="flex items-start gap-3">
                <button
                  onClick={() => setManualActivo(v => !v)}
                  className={`flex items-center gap-2 w-48 shrink-0 text-sm font-medium transition-colors ${manualActivo ? "text-[#B3985B]" : "text-gray-600 hover:text-gray-400"}`}>
                  <span className={`w-8 h-4 rounded-full flex items-center px-0.5 transition-colors ${manualActivo ? "bg-[#B3985B]" : "bg-[#333]"}`}>
                    <span className={`w-3 h-3 rounded-full bg-white transition-transform ${manualActivo ? "translate-x-4" : "translate-x-0"}`} />
                  </span>
                  Descuento manual
                </button>
                {manualActivo ? (
                  <div className="flex-1 space-y-2">
                    <div className="flex items-center gap-2">
                      {/* Selector % o $ */}
                      <div className="flex rounded-lg overflow-hidden border border-[#333]">
                        <button onClick={() => setManualEsMonto(false)}
                          className={`text-xs px-2.5 py-1 transition-colors ${!manualEsMonto ? "bg-[#B3985B] text-black font-semibold" : "text-gray-500 hover:text-white"}`}>%</button>
                        <button onClick={() => setManualEsMonto(true)}
                          className={`text-xs px-2.5 py-1 transition-colors ${manualEsMonto ? "bg-[#B3985B] text-black font-semibold" : "text-gray-500 hover:text-white"}`}>$</button>
                      </div>
                      <input type="number" min="0" step={manualEsMonto ? "1" : "0.5"}
                        value={manualValor} onChange={e => setManualValor(e.target.value)}
                        placeholder="0"
                        className="w-24 bg-[#1a1a1a] border border-[#B3985B] rounded-lg px-2 py-1.5 text-white text-sm text-right focus:outline-none" />
                      {!manualEsMonto && <span className="text-gray-400 text-sm">%</span>}
                      <span className="text-red-400 text-sm ml-auto">-{formatCurrency(resumen.montoManual)}</span>
                    </div>
                    <input value={manualRazon} onChange={e => setManualRazon(e.target.value)}
                      placeholder="Razón del descuento (interno, no aparece en PDF)…"
                      className="w-full bg-[#1a1a1a] border border-[#333] rounded-lg px-2 py-1.5 text-white text-xs focus:outline-none focus:border-[#B3985B]" />
                  </div>
                ) : (
                  <span className="text-gray-700 text-xs flex-1 italic self-center">% o $ · requiere razón interna</span>
                )}
              </div>

              {/* 4. Pago anticipado */}
              <div className="flex items-start gap-3">
                <button
                  onClick={() => setPagoAnticipadoActivo(v => !v)}
                  className={`flex items-center gap-2 w-48 shrink-0 text-sm font-medium transition-colors ${pagoAnticipadoActivo ? "text-[#B3985B]" : "text-gray-600 hover:text-gray-400"}`}>
                  <span className={`w-8 h-4 rounded-full flex items-center px-0.5 transition-colors ${pagoAnticipadoActivo ? "bg-[#B3985B]" : "bg-[#333]"}`}>
                    <span className={`w-3 h-3 rounded-full bg-white transition-transform ${pagoAnticipadoActivo ? "translate-x-4" : "translate-x-0"}`} />
                  </span>
                  Pago anticipado
                </button>
                {pagoAnticipadoActivo ? (
                  <div className="flex-1 space-y-2">
                    <div className="flex items-center gap-3">
                      <span className="text-white text-sm font-semibold">{cfgPctAnticipado}% sobre equipos neto</span>
                      <span className="text-green-400 text-sm ml-auto">-{formatCurrency(resumen.montoPagoAnticipadoFinal)}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="text-xs text-gray-500 shrink-0">Válido antes del:</label>
                      <input type="date" value={pagoAnticipadoFecha} onChange={e => setPagoAnticipadoFecha(e.target.value)}
                        className="bg-[#1a1a1a] border border-[#333] rounded-lg px-2 py-1 text-white text-xs focus:outline-none focus:border-[#B3985B]" />
                    </div>
                    <textarea value={pagoAnticipadoTexto || cfgTextoAnticipado.replace("{pct}", String(cfgPctAnticipado))}
                      onChange={e => setPagoAnticipadoTexto(e.target.value)}
                      rows={2} placeholder="Texto que aparecerá en el PDF…"
                      className="w-full bg-[#1a1a1a] border border-[#333] rounded-lg px-2 py-1.5 text-white text-xs focus:outline-none focus:border-[#B3985B] resize-none" />
                    <p className="text-[10px] text-gray-600">El total principal NO cambia — esta sección aparece separada al final del PDF</p>
                  </div>
                ) : (
                  <span className="text-gray-700 text-xs flex-1 italic self-center">{cfgPctAnticipado}% · genera sección separada en PDF</span>
                )}
              </div>

              {/* Totales */}
              <div className="pt-2 border-t border-[#222] space-y-1">
                {resumen.montoVolumen > 0 && (
                  <div className="flex justify-between text-xs text-gray-500">
                    <span>Desc. volumen ({cfgPctVolumen}%)</span>
                    <span className="text-red-400">-{formatCurrency(resumen.montoVolumen)}</span>
                  </div>
                )}
                {resumen.montoB2b > 0 && (
                  <div className="flex justify-between text-xs text-gray-500">
                    <span>Desc. B2B ({cfgPctB2b}%) sobre {formatCurrency(resumen.basePostVolumen)}</span>
                    <span className="text-red-400">-{formatCurrency(resumen.montoB2b)}</span>
                  </div>
                )}
                {resumen.montoManual > 0 && (
                  <div className="flex justify-between text-xs text-gray-500">
                    <span>Desc. manual {manualEsMonto ? "" : `(${parseFloat(manualValor) || 0}%)`}</span>
                    <span className="text-red-400">-{formatCurrency(resumen.montoManual)}</span>
                  </div>
                )}
                {resumen.montoDescuento > 0 && (
                  <div className="flex justify-between text-sm font-medium border-t border-[#222] pt-1">
                    <span className="text-white">Total descuento (equipos + paquetes)</span>
                    <span className="text-red-400 font-bold">-{formatCurrency(resumen.montoDescuento)}</span>
                  </div>
                )}
              </div>
              </>)}

              {/* Chofer + IVA (mantener) */}
              <div className="flex items-center gap-3 pt-2 border-t border-[#222]">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={incluirChofer} onChange={e => setIncluirChofer(e.target.checked)} className="w-4 h-4 rounded accent-[#B3985B]" />
                  <span className="text-sm text-gray-300">Incluir chofer de producción <span className="text-[#B3985B] font-semibold">+$500</span></span>
                </label>
              </div>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={aplicaIva} onChange={e => setAplicaIva(e.target.checked)} className="w-4 h-4 rounded accent-[#B3985B]" />
                  <span className="text-sm text-gray-300">Aplica IVA 16% (cliente pide factura)</span>
                </label>
              </div>
            </div>
          </Seccion>

          {/* ── Comisión interna (Gastos de Producción) ────────────── */}
          {(() => {
            // Fuente única de verdad: el resumen calcula la comisión sobre baseTotal
            // (SIN incluir los propios gastos, para no crear un % circular). Reusar sus
            // valores garantiza que el preview coincida exactamente con lo que se guarda.
            const base = resumen.baseTotal;
            const montoCalc = resumen.gastosProduccionMonto;
            return (
              <Seccion titulo="Comisión interna" hint="gastos de producción · se agrega al total del cliente">
                {/* Toggle */}
                <div className="flex items-center justify-between mb-3">
                  <label className="flex items-center gap-2.5 cursor-pointer" onClick={() => setGastosActivo(p => !p)}>
                    <div className={`relative w-10 h-5 rounded-full transition-colors ${gastosActivo ? 'bg-[#B3985B]' : 'bg-[#333]'}`}>
                      <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${gastosActivo ? 'translate-x-5' : 'translate-x-0'}`} />
                    </div>
                    <span className={`text-sm select-none ${gastosActivo ? 'text-white' : 'text-gray-500'}`}>
                      Agregar comisión interna
                    </span>
                  </label>
                  {gastosActivo && montoCalc > 0 && (
                    <span className="text-[#B3985B] font-bold text-base tabular-nums">{formatCurrency(montoCalc)}</span>
                  )}
                </div>

                {gastosActivo && (
                  <>
                    {/* Modo % o $ */}
                    <div className="flex gap-1 mb-3 bg-[#141414] border border-[#222] rounded-lg p-0.5 w-fit">
                      <button type="button" onClick={() => setGastosEsMonto(false)}
                        className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${!gastosEsMonto ? 'bg-[#B3985B] text-black' : 'text-gray-400 hover:text-white'}`}>
                        Porcentaje %
                      </button>
                      <button type="button" onClick={() => setGastosEsMonto(true)}
                        className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${gastosEsMonto ? 'bg-[#B3985B] text-black' : 'text-gray-400 hover:text-white'}`}>
                        Monto $
                      </button>
                    </div>

                    <div className="flex gap-2 items-end">
                      <div className="flex-1">
                        <p className="text-[10px] text-[#555] mb-1 px-1">
                          {gastosEsMonto ? 'Monto fijo de comisión' : 'Porcentaje sobre el total de la cotización'}
                        </p>
                        <div className="relative">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-sm">{gastosEsMonto ? '$' : '%'}</span>
                          <input
                            type="number" min="0"
                            step={gastosEsMonto ? "100" : "1"}
                            value={gastosValor}
                            onChange={e => setGastosValor(e.target.value)}
                            placeholder={gastosEsMonto ? '0.00' : '10'}
                            className="w-full bg-[#1a1a1a] border border-[#B3985B]/30 rounded-lg pl-7 pr-3 py-2 text-white text-sm text-right focus:outline-none focus:border-[#B3985B]"
                          />
                        </div>
                      </div>
                      {!gastosEsMonto && (
                        <button type="button" onClick={() => setGastosValor('10')}
                          className={`px-3 py-2 rounded-lg text-xs border transition-colors ${gastosValor === '10' ? 'bg-[#B3985B] border-[#B3985B] text-black font-bold' : 'border-[#333] text-gray-400 hover:border-[#B3985B] hover:text-[#B3985B]'}`}>
                          10%
                        </button>
                      )}
                    </div>

                    {!gastosEsMonto && (
                      <p className="text-[10px] text-gray-600 mt-2">
                        Base: {formatCurrency(base)} · {gastosValor || 0}% →{' '}
                        <span className="text-[#B3985B] font-semibold">{formatCurrency(montoCalc)}</span>
                      </p>
                    )}
                    <p className="text-[10px] text-gray-600 mt-1">
                      Se agrega como "Gastos de Producción" al total. No se muestra en el PDF del cliente.
                    </p>
                  </>
                )}
              </Seccion>
            );
          })()}

          {/* ── Observaciones ────────────────────────── */}
          <Seccion titulo="Observaciones">
            <textarea value={observaciones} onChange={e => setObservaciones(e.target.value)} rows={3}
              className="w-full bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B] resize-none"
              placeholder="Notas internas, condiciones especiales..." />
          </Seccion>
        </div>

        {/* ── Resumen sticky ── */}
        <div>
          <div className="sticky top-6 space-y-4">
            {/* Semáforo */}
            <div className={`rounded-xl border-2 p-4 ${sem.border} ${sem.bg}`}>
              <p className={`text-xs font-semibold uppercase tracking-wider ${sem.text}`}>Viabilidad</p>
              <p className={`text-2xl font-bold mt-1 ${sem.text}`}>{sem.label}</p>
              <p className={`text-sm mt-0.5 ${sem.text}`}>{formatPct(resumen.pctUtilidad)} utilidad est.</p>
              <div className="mt-2 h-2 bg-black/20 rounded-full overflow-hidden">
                <div className={`h-full rounded-full transition-all bg-current ${sem.text}`} style={{ width: `${Math.min(resumen.pctUtilidad * 100, 100)}%` }} />
              </div>
            </div>

            {/* Resumen de precios */}
            <div className="ms-stat-card space-y-2 text-sm">
              <div className="flex justify-between text-gray-400">
                <span>Equipos bruto</span>
                <span>{formatCurrency(resumen.subtotalEquiposBruto)}</span>
              </div>
              {resumen.subtotalPaquetes > 0 && (
                <div className="flex justify-between text-gray-400">
                  <span className="inline-flex items-center gap-1.5"><Package strokeWidth={1.75} className="w-3.5 h-3.5" /> Paquetes bruto</span>
                  <span>{formatCurrency(resumen.subtotalPaquetes)}</span>
                </div>
              )}
              {resumen.montoVolumen > 0 && (
                <div className="flex justify-between text-red-400 text-xs">
                  <span>Desc. volumen ({cfgPctVolumen}%)</span>
                  <span>-{formatCurrency(resumen.montoVolumen)}</span>
                </div>
              )}
              {resumen.montoB2b > 0 && (
                <div className="flex justify-between text-red-400 text-xs">
                  <span>Desc. B2B ({cfgPctB2b}%)</span>
                  <span>-{formatCurrency(resumen.montoB2b)}</span>
                </div>
              )}
              {resumen.montoManual > 0 && (
                <div className="flex justify-between text-red-400 text-xs">
                  <span>Desc. especial {!manualEsMonto ? `(${parseFloat(manualValor)||0}%)` : ""}</span>
                  <span>-{formatCurrency(resumen.montoManual)}</span>
                </div>
              )}
              {(resumen.montoDescuento > 0) && (
                <div className="flex justify-between text-white font-medium">
                  <span>Equipos neto</span>
                  <span>{formatCurrency(resumen.subtotalEquiposNeto)}</span>
                </div>
              )}
              {resumen.subtotalPaquetes > 0 && <div className="flex justify-between text-gray-400"><span className="inline-flex items-center gap-1.5"><Package strokeWidth={1.75} className="w-3.5 h-3.5" /> Paquetes neto</span><span>{formatCurrency(resumen.subtotalPaquetesNeto)}</span></div>}
              {resumen.subtotalExternos > 0 && <div className="flex justify-between text-gray-400"><span>Equipos terceros</span><span>{formatCurrency(resumen.subtotalExternos)}</span></div>}
              {resumen.subtotalOcasionales > 0 && <div className="flex justify-between text-gray-400"><span>Adicionales</span><span>{formatCurrency(resumen.subtotalOcasionales)}</span></div>}
              {resumen.subtotalOperacion > 0 && <div className="flex justify-between text-gray-400"><span>Operación técnica</span><span>{formatCurrency(resumen.subtotalOperacion)}</span></div>}
              {resumen.subtotalDJ > 0 && <div className="flex justify-between text-gray-400"><span>Servicio DJ</span><span>{formatCurrency(resumen.subtotalDJ)}</span></div>}
              {resumen.subtotalTransporte > 0 && <div className="flex justify-between text-gray-400"><span>Transporte</span><span>{formatCurrency(resumen.subtotalTransporte)}</span></div>}
              {resumen.subtotalComidas > 0 && <div className="flex justify-between text-gray-400"><span>Comidas</span><span>{formatCurrency(resumen.subtotalComidas)}</span></div>}
              {resumen.subtotalHospedaje > 0 && <div className="flex justify-between text-gray-400"><span>Hospedaje</span><span>{formatCurrency(resumen.subtotalHospedaje)}</span></div>}
              {resumen.subtotalChofer > 0 && <div className="flex justify-between text-gray-400"><span>Chofer de producción</span><span>{formatCurrency(resumen.subtotalChofer)}</span></div>}
              {resumen.gastosProduccionMonto > 0 && <div className="flex justify-between text-[#B3985B]"><span>Gastos de producción ({gastosEsMonto ? '' : `${gastosValor}% · `}{formatCurrency(resumen.gastosProduccionMonto)})</span><span>{formatCurrency(resumen.gastosProduccionMonto)}</span></div>}
              <div className="flex justify-between text-white font-semibold border-t border-[#333] pt-2"><span>Subtotal</span><span>{formatCurrency(resumen.total)}</span></div>
              {aplicaIva && <div className="flex justify-between text-gray-400"><span>IVA 16%</span><span>{formatCurrency(resumen.montoIva)}</span></div>}
              <div className="flex justify-between text-[#B3985B] font-bold text-base border-t border-[#333] pt-2"><span>Total</span><span>{formatCurrency(resumen.granTotal)}</span></div>
              {pagoAnticipadoActivo && resumen.montoPagoAnticipadoFinal > 0 && (
                <div className="mt-2 pt-2 border-t border-[#333] space-y-1 border border-green-900/30 rounded-lg p-2 bg-green-900/5">
                  <p className="text-green-400 text-xs font-semibold">Opción pago anticipado</p>
                  <div className="flex justify-between text-xs text-green-400"><span>Ahorro ({cfgPctAnticipado}%)</span><span>-{formatCurrency(resumen.montoPagoAnticipadoFinal)}</span></div>
                  <div className="flex justify-between text-xs text-white font-semibold"><span>Total c/ anticipo</span><span>{formatCurrency(resumen.totalConPagoAnticipado)}</span></div>
                </div>
              )}
              <div className="border-t border-[#222] pt-3 space-y-1 text-xs text-gray-500">
                <div className="flex justify-between"><span>Anticipo 50%</span><span className="text-white">{formatCurrency(resumen.granTotal * 0.5)}</span></div>
                <div className="flex justify-between"><span>Liquidación 50%</span><span className="text-white">{formatCurrency(resumen.granTotal * 0.5)}</span></div>
              </div>
            </div>

            <button onClick={guardar} disabled={saving} className="w-full py-3 rounded-xl bg-[#B3985B] text-black font-bold hover:bg-[#c9a96a] disabled:opacity-50">
              {saving ? "Guardando..." : "Guardar borrador"}
            </button>
          </div>
        </div>
      </div>

      {/* Panel déficit de stock */}
      {deficitInfo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-[#111] border border-[#2a2a2a] rounded-2xl p-6 max-w-md w-full mx-4">
            <div className="flex items-center gap-2 mb-4">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fb923c" strokeWidth="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
              <h3 className="text-white font-semibold">Stock insuficiente</h3>
            </div>
            <p className="text-gray-400 text-sm mb-4">
              Tienes <strong className="text-white">{deficitInfo.stockPropio}</strong> unidades disponibles. Necesitas <strong className="text-orange-400">{deficitInfo.deficit} más</strong> de un proveedor externo.
            </p>
            <p className="text-xs text-gray-500 mb-4">
              A quién se le renta se decide en el proyecto, no aquí. Esta información es interna y NO aparece en la cotización al cliente.
            </p>

            <div className="flex gap-2">
              <button type="button"
                onClick={() => {
                  if (deficitInfo) {
                    const deficit = {
                      cantidadPropia: deficitInfo.stockPropio,
                      cantidadExterna: deficitInfo.deficit,
                      // Quien mejor precio nos da queda anotado como sugerencia para el proyecto.
                      proveedorRentaId: deficitProveedores[0]?.proveedor.id ?? null,
                      notasInternas: null,
                    };
                    setLineasEquipo(prev => {
                      const idx = [...prev].reverse().findIndex(l => l.equipoId === deficitInfo.equipoId);
                      if (idx === -1) return prev;
                      const realIdx = prev.length - 1 - idx;
                      return prev.map((l, i) => i === realIdx ? { ...l, deficit } : l);
                    });
                  }
                  setDeficitInfo(null);
                }}
                className="flex-1 bg-[#B3985B] hover:bg-[#c9a96a] text-black text-sm font-bold py-2.5 rounded-xl transition-colors">
                Confirmar
              </button>
              <button type="button" onClick={() => setDeficitInfo(null)}
                className="px-4 text-sm text-gray-500 hover:text-gray-300 border border-[#2a2a2a] rounded-xl transition-colors">
                Omitir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: sustituir equipo por equivalente */}
      {swapLineaId && (() => {
        const linea = lineasEquipo.find(l => l.id === swapLineaId);
        const actual = linea ? equipos.find(e => e.id === linea.equipoId) : null;
        const catId = actual?.categoria?.id ?? null;
        const base = actual?.precioRenta ?? 0;
        const usados = new Set(lineasEquipo.map(l => l.equipoId));
        const candidatos = equipos
          .filter(e => e.id !== linea?.equipoId && !usados.has(e.id) && (catId ? e.categoria?.id === catId : true))
          .sort((a, b) => Math.abs(a.precioRenta - base) - Math.abs(b.precioRenta - base))
          .slice(0, 40);
        return (
          <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4 pt-16 overflow-y-auto" onClick={() => setSwapLineaId(null)}>
            <div className="bg-[#111] border border-[#2a2a2a] rounded-2xl p-5 max-w-lg w-full" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-white font-semibold text-sm">Sustituir por equivalente</h3>
                <button onClick={() => setSwapLineaId(null)} className="text-gray-500 hover:text-white text-lg leading-none">×</button>
              </div>
              {actual && (
                <div className="mb-3 rounded-lg border border-[#1e1e1e] bg-[#0d0d0d] px-3 py-2 flex items-center justify-between">
                  <span className="text-white text-sm truncate">Actual: {[actual.marca, actual.modelo].filter(Boolean).join(" ") || actual.descripcion}</span>
                  <span className="text-[#B3985B] text-sm shrink-0 ml-2">{formatCurrency(base)}</span>
                </div>
              )}
              <div className="space-y-1 max-h-[55vh] overflow-y-auto">
                {candidatos.length === 0 ? (
                  <p className="text-center text-gray-600 text-sm py-6">No hay equivalentes en la misma categoría.</p>
                ) : candidatos.map(e => {
                  const precio = preciosCliente[e.id] ?? e.precioRenta;
                  const delta = precio - base;
                  return (
                    <button key={e.id} type="button" onClick={() => swapEquipoLinea(swapLineaId, e.id)}
                      className="w-full flex items-center gap-2.5 text-left px-2 py-1.5 rounded-lg border border-[#1e1e1e] bg-[#0d0d0d] hover:border-[#B3985B]/40 transition-colors">
                      <span className="w-9 h-9 rounded bg-[#141414] overflow-hidden shrink-0 flex items-center justify-center">
                        {e.imagenUrl ? (
                          <img src={e.imagenUrl} alt="" className="w-full h-full object-contain p-0.5" />
                        ) : <Package className="w-4 h-4 text-gray-700" />}
                      </span>
                      <div className="flex-1 min-w-0">
                        <p className="text-white text-xs font-medium truncate">{[e.marca, e.modelo].filter(Boolean).join(" ") || e.descripcion}</p>
                        <p className="text-gray-500 text-[10px] truncate">{e.categoria?.nombre}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-[#B3985B] text-xs">{formatCurrency(precio)}</p>
                        <p className={`text-[10px] ${delta > 0 ? "text-red-400" : delta < 0 ? "text-emerald-400" : "text-gray-600"}`}>
                          {delta === 0 ? "igual" : `${delta > 0 ? "+" : "−"}${formatCurrency(Math.abs(delta))}`}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}


// ── Cascade Catalog Selector (productos / paquetes) ───────────────────────────
// Misma vista que SelectorEquipoCascada (categorías a la izquierda, búsqueda +
// lista con miniaturas a la derecha), pero genérica sobre CascadeItem.
function CascadeCatalogSelect({
  value, onChange, grupos, placeholder, categoriaLabel,
}: {
  value: string;
  onChange: (id: string) => void;
  grupos: [string, CascadeItem[]][];
  placeholder: string;
  categoriaLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const [activeCat, setActiveCat] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  useEffect(() => {
    if (open && !activeCat && grupos.length > 0) setActiveCat(grupos[0][0]);
  }, [open, activeCat, grupos]);

  useEffect(() => {
    if (activeCat && searchRef.current) { setSearch(''); searchRef.current.focus(); }
  }, [activeCat]);

  const allItems = grupos.flatMap(([, items]) => items);
  const selected = allItems.find(i => i.id === value);

  const q = search.toLowerCase().trim();
  const items = q
    ? allItems.filter(i => coincide(search, i.nombre, i.sub))
    : activeCat
    ? (grupos.find(([cat]) => cat === activeCat)?.[1] ?? [])
    : [];

  function handleSelect(id: string) { onChange(id); setOpen(false); setSearch(''); }
  function handleClear(e: React.MouseEvent) { e.stopPropagation(); onChange(''); }

  return (
    <div ref={containerRef} className="relative w-full">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className={`w-full flex items-center justify-between bg-[#1a1a1a] border ${
          open ? 'border-[#B3985B]/60' : 'border-[#2a2a2a]'
        } rounded-lg px-3 py-2 text-sm text-left focus:outline-none hover:border-[#B3985B]/60 transition-colors`}
      >
        <span className={selected ? 'text-white truncate flex-1' : 'text-gray-500 flex-1'}>
          {selected ? selected.nombre : placeholder}
        </span>
        <div className="flex items-center gap-1 shrink-0 ml-2">
          {value && (
            <span
              role="button" tabIndex={0}
              onClick={handleClear}
              onKeyDown={e => e.key === 'Enter' && handleClear(e as unknown as React.MouseEvent)}
              className="text-gray-600 hover:text-gray-300 text-sm leading-none px-0.5 cursor-pointer transition-colors"
            >×</span>
          )}
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            className={`text-gray-600 transition-transform ${open ? 'rotate-180' : ''}`}>
            <path d="M6 9l6 6 6-6"/>
          </svg>
        </div>
      </button>

      {open && (
        <div
          className="absolute z-50 top-full mt-1 left-0 bg-[#0d0d0d] border border-[#222] rounded-xl shadow-2xl overflow-hidden flex"
          style={{ minWidth: Math.max(460, containerRef.current?.offsetWidth ?? 460) }}
        >
          {/* Categorías */}
          <div className="w-44 shrink-0 border-r border-[#1a1a1a] py-1 overflow-y-auto" style={{ maxHeight: 260 }}>
            {grupos.length === 0 ? (
              <p className="text-gray-600 text-xs px-3 py-4">Sin {categoriaLabel}</p>
            ) : grupos.map(([cat, its]) => (
              <button
                key={cat}
                type="button"
                onMouseEnter={() => setActiveCat(cat)}
                onClick={() => setActiveCat(cat)}
                className={`w-full text-left px-3 py-1.5 text-xs transition-colors flex items-center justify-between ${
                  activeCat === cat ? 'bg-[#1a1a1a] text-white' : 'text-gray-500 hover:text-gray-300 hover:bg-[#111]'
                }`}
              >
                <span className="truncate">{cat}</span>
                <span className="text-gray-700 text-[10px] shrink-0 ml-1">({its.length})</span>
              </button>
            ))}
          </div>

          {/* Lista */}
          <div className="flex-1 flex flex-col min-w-0" style={{ maxHeight: 260 }}>
            {activeCat ? (
              <>
                <div className="px-3 py-2 border-b border-[#1a1a1a] shrink-0">
                  <input
                    ref={searchRef}
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    placeholder={`Buscar ${categoriaLabel}...`}
                    className="w-full bg-[#111] border border-[#1a1a1a] rounded-lg px-2 py-1.5 text-white text-xs focus:outline-none focus:border-[#B3985B]/50"
                  />
                </div>
                <div className="overflow-y-auto flex-1">
                  {items.length === 0 ? (
                    <p className="text-gray-600 text-xs px-3 py-4 text-center">Sin resultados</p>
                  ) : (
                    items.map(it => {
                      const isSelected = value === it.id;
                      return (
                        <button
                          key={it.id}
                          type="button"
                          onClick={() => handleSelect(it.id)}
                          className={`w-full text-left px-3 py-2 text-xs transition-colors flex items-center gap-2 ${
                            isSelected ? 'bg-[#B3985B]/10 text-[#B3985B]' : 'text-gray-400 hover:bg-[#111] hover:text-white'
                          }`}
                        >
                          {it.imagenUrl ? (
                            <img src={it.imagenUrl} alt="" className="w-8 h-8 object-contain rounded bg-[#0a0a0a] p-0.5 shrink-0" />
                          ) : (
                            <span className="w-8 h-8 rounded bg-[#141414] shrink-0 flex items-center justify-center">
                              <Package className="w-3.5 h-3.5 text-gray-700" />
                            </span>
                          )}
                          <span className="flex-1 min-w-0">
                            <span className="block font-medium truncate">{it.nombre}</span>
                            {it.sub && <span className="block text-[10px] text-gray-500 truncate">{it.sub}</span>}
                          </span>
                          <span className="shrink-0 text-[10px] whitespace-nowrap text-gray-600">
                            {it.precio != null && it.precio > 0 ? formatCurrency(it.precio) : 'INCLUYE'}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            ) : (
              <p className="text-gray-600 text-xs px-4 py-6 text-center">Pasa el cursor sobre una categoría</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function NuevaCotizacionPage() {
  return (
    <Suspense fallback={<div className="text-gray-400 text-sm p-8">Cargando cotizador...</div>}>
      <CotizadorForm />
    </Suspense>
  );
}
