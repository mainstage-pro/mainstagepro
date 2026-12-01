"use client";

// Personal técnico del proyecto, editable en línea.
//
// Un puesto se edita donde se ve: técnico, rol, jornada, nivel, tarifa y
// descripción guardan al cambiar (o al salir del campo), sin botón "Editar".
// Una jornada (día + tipo) se abre eligiendo los roles que lleva; los puestos
// nacen vacíos y luego se llenan renglón por renglón.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Combobox, type ComboboxOption } from "@/components/Combobox";

// ─── Tipos mínimos (la página tiene los completos) ───────────────────────────
export interface RolTabulador {
  id: string; nombre: string; tipoPago: string;
  tarifaAAACorta: number | null; tarifaAAAMedia: number | null; tarifaAAALarga: number | null;
  tarifaPlanaAAA: number | null; tarifaPlanaAA: number | null; tarifaPlanaA: number | null;
  tarifaHoraAAA: number | null; tarifaHoraAA: number | null; tarifaHoraA: number | null;
}
export interface TecnicoOpcion { id: string; nombre: string; nivel: string; rol: { nombre: string } | null }
export interface PuestoInline {
  id: string;
  participacion: string | null;
  fechaJornada: string | null;
  nivel: string | null;
  jornada: string | null;
  responsabilidad: string | null;
  rolEnEvento: string | null;
  tarifaAcordada: number | null;
  estadoPago: string;
  esAdicional: boolean;
  confirmado: boolean;
  necesitaRevision: boolean;
  tecnico: { id: string; nombre: string } | null;
  rolTecnico: { id: string; nombre: string } | null;
}

export const PARTICIPACIONES = [
  { value: "MONTAJE", label: "Montaje" },
  { value: "OPERACION", label: "Operación" },
  { value: "DESMONTAJE", label: "Desmontaje" },
  { value: "TRANSPORTE", label: "Transporte" },
  { value: "OTRO", label: "Otro" },
];
const JORNADAS = [
  { value: "CORTA", label: "0–8h" },
  { value: "MEDIA", label: "8–12h" },
  { value: "LARGA", label: "12+h" },
];
const NIVELES = ["A", "AA", "AAA"];

// ─── Tarifa del tabulador ────────────────────────────────────────────────────
// Misma regla que el alta clásica: jornada para POR_JORNADA, nivel para el resto,
// más el sobreprecio de zona.
export function tarifaTabulador(
  rol: RolTabulador | undefined,
  jornada: string | null,
  nivel: string | null,
  zona: string | null | undefined,
): number | null {
  if (!rol) return null;
  const zonaBonus = zona === "BAJIO" ? 500 : zona === "NACIONAL" ? 800 : 0;
  const n = (nivel || "AAA") as "AAA" | "AA" | "A";
  let base: number | null = null;
  if (rol.tipoPago === "POR_JORNADA") {
    const j = jornada || "CORTA";
    base = j === "CORTA" ? rol.tarifaAAACorta : j === "MEDIA" ? rol.tarifaAAAMedia : rol.tarifaAAALarga;
  } else if (rol.tipoPago === "TARIFA_PLANA" || rol.tipoPago === "POR_PROYECTO") {
    base = rol[`tarifaPlana${n}`];
  } else if (rol.tipoPago === "POR_HORA") {
    base = rol[`tarifaHora${n}`];
  }
  return base != null ? base + zonaBonus : null;
}

// ─── Piezas de UI ────────────────────────────────────────────────────────────
const ghost =
  "w-full bg-transparent border border-transparent hover:border-[#2a2a2a] focus:border-[#B3985B]/60 focus:bg-[#141414] rounded-md px-2 py-1 text-sm text-white placeholder:text-gray-600 focus:outline-none transition-colors disabled:opacity-40 disabled:hover:border-transparent";

function Etiqueta({ children }: { children: ReactNode }) {
  return <span className="block text-[10px] uppercase tracking-wider text-gray-600 mb-0.5 px-2">{children}</span>;
}

function Segmentado({ value, options, onChange, disabled }: {
  value: string | null;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="inline-flex rounded-md border border-[#2a2a2a] bg-[#0d0d0d] p-0.5 ml-2">
      {options.map(o => {
        const activo = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            disabled={disabled}
            onClick={() => !activo && onChange(o.value)}
            className={`px-2 py-0.5 text-xs rounded transition-colors disabled:opacity-40 ${activo ? "bg-[#B3985B]/20 text-[#B3985B] font-semibold" : "text-gray-500 hover:text-gray-200"}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

// Texto que guarda al salir del campo (o con Enter), solo si cambió.
function TextoInline({ value, placeholder, onSave, className = "", tipo = "text", prefijo }: {
  value: string;
  placeholder: string;
  onSave: (v: string) => void;
  className?: string;
  tipo?: "text" | "number";
  prefijo?: string;
}) {
  const [v, setV] = useState(value);
  useEffect(() => { setV(value); }, [value]);
  return (
    <div className="relative">
      {prefijo && <span className="absolute left-2 top-1/2 -translate-y-1/2 text-sm text-gray-600 pointer-events-none">{prefijo}</span>}
      <input
        type={tipo}
        inputMode={tipo === "number" ? "decimal" : undefined}
        value={v}
        placeholder={placeholder}
        onChange={e => setV(e.target.value)}
        onBlur={() => { if (v.trim() !== value.trim()) onSave(v.trim()); }}
        onKeyDown={e => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") { setV(value); (e.target as HTMLInputElement).blur(); }
        }}
        className={`${ghost} ${prefijo ? "pl-5" : ""} ${className}`}
      />
    </div>
  );
}

function Stepper({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <div className="inline-flex items-center rounded-md border border-[#2a2a2a] bg-[#0d0d0d] shrink-0">
      <button type="button" onClick={() => onChange(Math.max(1, value - 1))} className="px-2 py-1 text-gray-500 hover:text-white text-sm">−</button>
      <span className="w-6 text-center text-sm text-white tabular-nums">{value}</span>
      <button type="button" onClick={() => onChange(Math.min(20, value + 1))} className="px-2 py-1 text-gray-500 hover:text-white text-sm">+</button>
    </div>
  );
}

// Opciones de técnico: primero los que tienen el rol del puesto.
export function opcionesTecnico(tecnicos: TecnicoOpcion[], rolNombre: string | null | undefined): ComboboxOption[] {
  const coinciden = rolNombre ? tecnicos.filter(t => t.rol?.nombre === rolNombre) : [];
  const resto = rolNombre ? tecnicos.filter(t => t.rol?.nombre !== rolNombre) : tecnicos;
  const op = (t: TecnicoOpcion, group?: string) => ({ value: t.id, label: `${t.nombre} · ${t.rol?.nombre ?? "Sin rol"} · ${t.nivel}`, group });
  return [
    { value: "__nuevo__", label: "＋ Registrar nuevo técnico", pin: true },
    ...coinciden.map(t => op(t, coinciden.length ? "Con este rol" : undefined)),
    ...resto.map(t => op(t, coinciden.length ? "Otros técnicos" : undefined)),
  ];
}

// ─── Renglón de un puesto ────────────────────────────────────────────────────
export function FilaPuesto({
  p, roles, rolOptions, tecnicos, zona, verCostos,
  onPatch, onEliminar, onNuevoTecnico,
  disciplina, badges, accionesDerecha, pie, debajoTecnico,
}: {
  p: PuestoInline;
  roles: RolTabulador[];
  rolOptions: ComboboxOption[];
  tecnicos: TecnicoOpcion[];
  zona: string | null | undefined;
  verCostos: boolean;
  onPatch: (body: Record<string, unknown>) => Promise<void>;
  onEliminar: () => void;
  onNuevoTecnico: (nombre: string) => void;
  disciplina: ReactNode;
  badges?: ReactNode;
  accionesDerecha?: ReactNode;
  pie?: ReactNode;
  debajoTecnico?: ReactNode;
}) {
  const [mas, setMas] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const pagado = p.estadoPago === "PAGADO";
  const rolActual = roles.find(r => r.id === p.rolTecnico?.id);
  const porJornada = !rolActual || rolActual.tipoPago === "POR_JORNADA";
  const tecOpts = useMemo(() => opcionesTecnico(tecnicos, p.rolTecnico?.nombre), [tecnicos, p.rolTecnico?.nombre]);

  async function guardar(body: Record<string, unknown>) {
    setGuardando(true);
    try { await onPatch(body); } finally { setGuardando(false); }
  }

  // Al mover rol/jornada/nivel, la tarifa sigue al tabulador solo si no se había
  // negociado a mano (vacía o igual a lo que el tabulador daba antes).
  function conTarifa(body: { rolTecnicoId?: string | null; jornada?: string; nivel?: string }) {
    if (!verCostos || pagado) return body;
    const antes = tarifaTabulador(rolActual, p.jornada, p.nivel, zona);
    const rolNuevo = "rolTecnicoId" in body ? roles.find(r => r.id === body.rolTecnicoId) : rolActual;
    const despues = tarifaTabulador(rolNuevo, body.jornada ?? p.jornada, body.nivel ?? p.nivel, zona);
    const sinNegociar = p.tarifaAcordada == null || (antes != null && Math.abs(p.tarifaAcordada - antes) < 0.01);
    return sinNegociar && despues != null ? { ...body, tarifaAcordada: despues } : body;
  }

  const borde = p.necesitaRevision ? "border-l-amber-700/60 bg-amber-950/10" : p.confirmado ? "border-l-green-700/60" : p.tecnico ? "border-l-[#2a2a2a]" : "border-l-[#B3985B]/40";

  return (
    <div className={`group px-4 py-3 border-b border-[#141414] last:border-0 border-l-2 ${borde}`}>
      {/* Cabecera: rol del puesto + etiquetas + acciones */}
      <div className="flex items-center gap-2">
        <div className="shrink-0">{disciplina}</div>
        <div className="min-w-[180px] flex-1 max-w-[320px]">
          <Combobox
            value={p.rolTecnico?.id ?? ""}
            placeholder="Elige el rol del puesto…"
            onChange={v => { if (v && v !== p.rolTecnico?.id) guardar(conTarifa({ rolTecnicoId: v })); }}
            options={rolOptions}
            className={`${ghost} font-medium ${p.rolTecnico ? "" : "border-amber-800/50 text-amber-300"}`}
          />
        </div>
        <div className="flex items-center gap-1.5 flex-wrap flex-1 min-w-0">{badges}</div>
        {guardando && <span className="text-[10px] text-gray-600 shrink-0">Guardando…</span>}
        <div className="flex items-center gap-1 shrink-0">
          {accionesDerecha}
          <button
            type="button"
            onClick={() => setMas(v => !v)}
            title="Más opciones: tipo, día, función, adicional"
            className={`text-xs px-1.5 py-0.5 rounded border transition-colors ${mas ? "border-[#B3985B]/60 text-[#B3985B]" : "border-transparent text-gray-600 hover:text-gray-300 hover:border-[#333]"}`}
          >
            ⋯
          </button>
          <button type="button" onClick={onEliminar} title="Quitar puesto" className="text-gray-600 hover:text-red-400 text-base leading-none transition-colors px-1">×</button>
        </div>
      </div>

      {/* Campos principales */}
      <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[minmax(220px,1.6fr)_auto_auto_minmax(110px,0.6fr)] gap-x-3 gap-y-2 items-end">
        <div>
          <Etiqueta>Técnico</Etiqueta>
          <Combobox
            value={p.tecnico?.id ?? ""}
            disabled={!p.rolTecnico}
            placeholder={p.rolTecnico ? "Asignar técnico…" : "Elige el rol primero"}
            onChange={(v, q) => {
              if (v === "__nuevo__") onNuevoTecnico(q);
              else if (v && v !== p.tecnico?.id) guardar({ tecnicoId: v });
            }}
            options={tecOpts}
            className={`${ghost} ${p.tecnico ? "font-medium" : "border-dashed border-[#333] text-gray-400"}`}
          />
        </div>
        {porJornada ? (
          <div>
            <Etiqueta>Jornada</Etiqueta>
            <Segmentado value={p.jornada ?? "CORTA"} options={JORNADAS} disabled={pagado} onChange={v => guardar(conTarifa({ jornada: v }))} />
          </div>
        ) : <div className="hidden lg:block" />}
        <div>
          <Etiqueta>Nivel</Etiqueta>
          <Segmentado value={p.nivel ?? "AAA"} options={NIVELES.map(n => ({ value: n, label: n }))} disabled={pagado} onChange={v => guardar(conTarifa({ nivel: v }))} />
        </div>
        {verCostos ? (
          <div>
            <Etiqueta>Tarifa</Etiqueta>
            <TextoInline
              tipo="number"
              prefijo="$"
              value={p.tarifaAcordada != null ? String(p.tarifaAcordada) : ""}
              placeholder={(() => { const t = tarifaTabulador(rolActual, p.jornada, p.nivel, zona); return t != null ? String(t) : "0"; })()}
              onSave={v => guardar({ tarifaAcordada: v === "" ? null : parseFloat(v) })}
              className="tabular-nums"
            />
          </div>
        ) : <div className="hidden lg:block" />}
      </div>

      {debajoTecnico}

      <div className="mt-1">
        <TextoInline
          value={p.responsabilidad ?? ""}
          placeholder="Descripción · ¿qué hará en el evento?"
          onSave={v => guardar({ responsabilidad: v || null })}
          className="text-xs text-gray-300"
        />
      </div>

      {mas && (
        <div className="mt-2 p-2 rounded-lg bg-[#0d0d0d] border border-[#1e1e1e] grid grid-cols-1 sm:grid-cols-[auto_auto_1fr_auto] gap-x-3 gap-y-2 items-end">
          <div>
            <Etiqueta>Tipo</Etiqueta>
            <Segmentado value={p.participacion ?? "OPERACION"} options={PARTICIPACIONES} onChange={v => guardar({ participacion: v })} />
          </div>
          <div>
            <Etiqueta>Día</Etiqueta>
            <input
              type="date"
              defaultValue={p.fechaJornada ?? ""}
              onBlur={e => { if ((e.target.value || null) !== (p.fechaJornada || null)) guardar({ fechaJornada: e.target.value || null }); }}
              className={`${ghost} [color-scheme:dark]`}
            />
          </div>
          <div>
            <Etiqueta>Función en el evento</Etiqueta>
            <TextoInline value={p.rolEnEvento ?? ""} placeholder="Ej: Operador FOH" onSave={v => guardar({ rolEnEvento: v || null })} />
          </div>
          <label className="flex items-center gap-2 cursor-pointer select-none px-2 pb-1.5" title="Fuera de lo cotizado · marcador interno, no aparece en PDFs">
            <input type="checkbox" checked={p.esAdicional} onChange={e => guardar({ esAdicional: e.target.checked })} className="accent-[#B3985B] w-3.5 h-3.5" />
            <span className="text-xs text-gray-400">Adicional</span>
          </label>
        </div>
      )}

      {pie && <div className="flex items-center gap-2 flex-wrap mt-2 px-2">{pie}</div>}
    </div>
  );
}

// ─── Elegir roles (rol + cantidad) ───────────────────────────────────────────
interface RenglonRol { rolId: string; cantidad: number }

function ListaRoles({ filas, setFilas, rolOptions }: {
  filas: RenglonRol[];
  setFilas: (f: RenglonRol[]) => void;
  rolOptions: ComboboxOption[];
}) {
  return (
    <div className="space-y-1.5">
      {filas.map((f, i) => (
        <div key={i} className="flex items-center gap-2">
          <div className="flex-1 min-w-0">
            <Combobox
              value={f.rolId}
              placeholder="Buscar rol técnico…"
              onChange={v => setFilas(filas.map((x, j) => j === i ? { ...x, rolId: v } : x))}
              options={rolOptions}
              className="w-full bg-[#141414] border border-[#2a2a2a] rounded-md px-2.5 py-1.5 text-white text-sm focus:outline-none focus:border-[#B3985B]/60"
            />
          </div>
          <Stepper value={f.cantidad} onChange={n => setFilas(filas.map((x, j) => j === i ? { ...x, cantidad: n } : x))} />
          <button
            type="button"
            onClick={() => setFilas(filas.length === 1 ? [{ rolId: "", cantidad: 1 }] : filas.filter((_, j) => j !== i))}
            className="text-gray-600 hover:text-red-400 px-1 text-base leading-none"
            title="Quitar"
          >×</button>
        </div>
      ))}
      <button type="button" onClick={() => setFilas([...filas, { rolId: "", cantidad: 1 }])} className="text-xs text-gray-500 hover:text-[#B3985B] transition-colors px-1">
        + Otro rol
      </button>
    </div>
  );
}

// ─── Abrir jornada: día + tipo + roles ───────────────────────────────────────
export interface DiaSugerido { fecha: string; label: string; participacion: string }

export function NuevaJornada({ dias, fechaInicial, participacionInicial, rolOptions, onCrear, onCerrar }: {
  dias: DiaSugerido[];
  fechaInicial?: string | null;
  participacionInicial?: string;
  rolOptions: ComboboxOption[];
  onCrear: (fecha: string | null, participacion: string, roles: RenglonRol[]) => Promise<void>;
  onCerrar: () => void;
}) {
  const [fecha, setFecha] = useState<string>(fechaInicial ?? dias.find(d => d.participacion === "OPERACION")?.fecha ?? "");
  const [part, setPart] = useState(participacionInicial ?? "OPERACION");
  const [filas, setFilas] = useState<RenglonRol[]>([{ rolId: "", cantidad: 1 }]);
  const [creando, setCreando] = useState(false);
  const validas = filas.filter(f => f.rolId);
  const total = validas.reduce((s, f) => s + f.cantidad, 0);
  const fmtDia = (s: string) => new Date(s + "T12:00:00Z").toLocaleDateString("es-MX", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
  const enLista = dias.some(d => d.fecha === fecha);

  return (
    <div className="rounded-xl border border-[#B3985B]/30 bg-[#0d0d0d] p-4 space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-white">Abrir jornada</p>
        <button type="button" onClick={onCerrar} className="text-gray-600 hover:text-white text-lg leading-none">×</button>
      </div>

      <div>
        <p className="text-[10px] uppercase tracking-wider text-gray-500 mb-1.5">1 · Día</p>
        <div className="flex flex-wrap items-center gap-1.5">
          {dias.map(d => (
            <button
              key={`${d.fecha}-${d.participacion}`}
              type="button"
              onClick={() => { setFecha(d.fecha); setPart(d.participacion); }}
              className={`px-2.5 py-1 rounded-full text-xs border transition-colors capitalize ${fecha === d.fecha && part === d.participacion ? "border-[#B3985B] bg-[#B3985B]/15 text-[#B3985B]" : "border-[#2a2a2a] text-gray-400 hover:border-[#444] hover:text-white"}`}
            >
              <span className="text-gray-500 normal-case">{d.label} · </span>{fmtDia(d.fecha)}
            </button>
          ))}
          <input
            type="date"
            value={enLista ? "" : fecha}
            onChange={e => setFecha(e.target.value)}
            className={`px-2 py-0.5 rounded-full text-xs border bg-transparent [color-scheme:dark] focus:outline-none ${!enLista && fecha ? "border-[#B3985B] text-[#B3985B]" : "border-[#2a2a2a] text-gray-500"}`}
            title="Otra fecha"
          />
        </div>
      </div>

      <div>
        <p className="text-[10px] uppercase tracking-wider text-gray-500 mb-1.5">2 · Tipo</p>
        <Segmentado value={part} options={PARTICIPACIONES} onChange={setPart} />
      </div>

      <div>
        <p className="text-[10px] uppercase tracking-wider text-gray-500 mb-1.5">3 · Roles técnicos</p>
        <ListaRoles filas={filas} setFilas={setFilas} rolOptions={rolOptions} />
      </div>

      <div className="flex items-center justify-end gap-3 pt-1">
        <button type="button" onClick={onCerrar} className="text-xs text-gray-500 hover:text-white">Cancelar</button>
        <button
          type="button"
          disabled={creando || total === 0 || !fecha}
          onClick={async () => {
            setCreando(true);
            try { await onCrear(fecha || null, part, validas); onCerrar(); } finally { setCreando(false); }
          }}
          className="bg-[#B3985B] hover:bg-[#c9a96a] disabled:opacity-40 text-black text-sm font-semibold px-4 py-1.5 rounded-lg transition-colors"
        >
          {creando ? "Abriendo…" : total > 0 ? `Abrir jornada · ${total} puesto${total !== 1 ? "s" : ""}` : "Abrir jornada"}
        </button>
      </div>
    </div>
  );
}

// ─── Agregar roles a una jornada ya abierta ──────────────────────────────────
export function AgregarRoles({ rolOptions, onCrear, onCerrar }: {
  rolOptions: ComboboxOption[];
  onCrear: (roles: RenglonRol[]) => Promise<void>;
  onCerrar: () => void;
}) {
  const [filas, setFilas] = useState<RenglonRol[]>([{ rolId: "", cantidad: 1 }]);
  const [creando, setCreando] = useState(false);
  const validas = filas.filter(f => f.rolId);
  const total = validas.reduce((s, f) => s + f.cantidad, 0);
  return (
    <div className="mx-4 my-2 p-3 rounded-lg border border-[#B3985B]/25 bg-[#0d0d0d] space-y-2">
      <ListaRoles filas={filas} setFilas={setFilas} rolOptions={rolOptions} />
      <div className="flex items-center justify-end gap-3">
        <button type="button" onClick={onCerrar} className="text-xs text-gray-500 hover:text-white">Cancelar</button>
        <button
          type="button"
          disabled={creando || total === 0}
          onClick={async () => {
            setCreando(true);
            try { await onCrear(validas); onCerrar(); } finally { setCreando(false); }
          }}
          className="bg-[#B3985B] hover:bg-[#c9a96a] disabled:opacity-40 text-black text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors"
        >
          {creando ? "Agregando…" : total > 0 ? `Agregar ${total} puesto${total !== 1 ? "s" : ""}` : "Agregar"}
        </button>
      </div>
    </div>
  );
}

