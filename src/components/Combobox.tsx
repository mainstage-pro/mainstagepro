"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { coincide } from "@/lib/buscar";

export interface ComboboxOption {
  value: string;
  label: string;
  // Encabezado de sección. Se pinta cuando cambia respecto a la opción anterior.
  group?: string;
  // Sobrevive al filtro de texto: sirve para un "＋ Registrar nuevo…" que no
  // debe desaparecer solo porque lo que se escribió no está en el catálogo.
  pin?: boolean;
}

interface Props {
  value: string;
  // El segundo argumento es lo que el usuario tenía escrito al elegir la
  // opción: una opción fijada (`pin`) como "＋ Registrar nuevo…" lo usa para
  // no hacer escribir el nombre dos veces.
  onChange: (value: string, query: string) => void;
  options: ComboboxOption[];
  // Lista mostrada en reposo (sin búsqueda). Si se omite, se usa `options`.
  // Permite mostrar un subconjunto acotado al abrir, pero buscar sobre `options` completo al escribir.
  idleOptions?: ComboboxOption[];
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  // Abre la lista en cuanto se monta (para editores de clic-para-editar).
  autoFocus?: boolean;
}

export function Combobox({
  value,
  onChange,
  options,
  idleOptions,
  placeholder = "Seleccionar...",
  className = "",
  disabled = false,
  autoFocus = false,
}: Props) {
  const selectedLabel = options.find(o => o.value === value)?.label ?? "";
  const [query, setQuery] = useState(selectedLabel);
  const [open, setOpen] = useState(false);
  const [dropStyle, setDropStyle] = useState<React.CSSProperties>({});
  const inputRef = useRef<HTMLInputElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Keep display text in sync when value changes externally OR when options load async
  // (selectedLabel is a string — React only re-runs the effect when its value actually changes)
  useEffect(() => {
    if (!open) setQuery(selectedLabel);
  }, [selectedLabel]); // eslint-disable-line react-hooks/exhaustive-deps

  const isFiltering = query !== selectedLabel;
  const pinned = options.filter(o => o.pin);
  const filtered = isFiltering && query.trim()
    ? [...pinned, ...options.filter(o => !o.pin && coincide(query, o.label))]
    : (idleOptions ?? options);

  function updatePosition() {
    if (!inputRef.current) return;
    const r = inputRef.current.getBoundingClientRect();
    const margin = 8;
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    // En pantallas chicas el input puede ser muy angosto; el panel necesita un
    // ancho legible propio, recortado al viewport.
    const width = Math.min(Math.max(r.width, 240), vw - margin * 2);
    const left = Math.min(Math.max(r.left, margin), vw - width - margin);
    const below = vh - r.bottom - margin;
    const above = r.top - margin;
    const flip = below < 200 && above > below;
    setDropStyle({
      position: "fixed",
      top: flip ? undefined : r.bottom + 4,
      bottom: flip ? vh - r.top + 4 : undefined,
      left,
      width,
      maxHeight: Math.min(Math.max(flip ? above : below, 120), 320),
      zIndex: 9999,
    });
  }

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // `position: fixed` no sigue al scroll: hay que recolocar el panel mientras está abierto.
  useEffect(() => {
    if (!open) return;
    const onMove = () => updatePosition();
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [open]);

  function handleFocus() {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    updatePosition();
    setQuery("");
    setOpen(true);
  }

  function handleBlur() {
    closeTimer.current = setTimeout(() => {
      setOpen(false);
      setQuery(selectedLabel);
    }, 150);
  }

  function select(opt: ComboboxOption) {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    const typed = query;
    onChange(opt.value, typed);
    setQuery(opt.label);
    setOpen(false);
  }

  const defaultCls =
    "w-full bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B] disabled:opacity-50";

  const dropdown = open && !disabled && filtered.length > 0 && (
    <div style={dropStyle} className="bg-[#111] border border-[#333] rounded-lg shadow-[0_0_30px_rgba(0,0,0,1)] overflow-y-auto overscroll-contain">
      {filtered.map((opt, i) => (
        <div key={opt.value}>
          {opt.group && opt.group !== filtered[i - 1]?.group && (
            <div className="px-3 py-1 text-[10px] uppercase tracking-wide text-gray-500 bg-[#0d0d0d] border-b border-[#1a1a1a]">
              {opt.group}
            </div>
          )}
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              select(opt);
            }}
            className={`w-full text-left px-3 py-2.5 text-sm leading-snug hover:bg-[#1a1a1a] transition-colors border-b border-[#1a1a1a] last:border-0 ${
              opt.value === value ? "text-[#B3985B] font-medium" : "text-white"
            }`}
          >
            {opt.label}
          </button>
        </div>
      ))}
    </div>
  );

  return (
    <div className="relative">
      <input
        ref={inputRef}
        value={query}
        onChange={e => { setQuery(e.target.value); setOpen(true); }}
        onFocus={handleFocus}
        onBlur={handleBlur}
        placeholder={placeholder}
        disabled={disabled}
        className={className || defaultCls}
        autoComplete="off"
      />
      {typeof document !== "undefined" && dropdown && createPortal(dropdown, document.body)}
    </div>
  );
}
