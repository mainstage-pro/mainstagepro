"use client";

import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import type { LugarGoogle, SugerenciaLugar } from "@/lib/maps";

interface Props {
  /** Se llama al elegir una sugerencia, con el detalle ya resuelto. */
  onSelect: (lugar: LugarGoogle) => void;
  placeholder?: string;
  /** Texto inicial (ej. el nombre que ya se escribió). */
  inicial?: string;
  className?: string;
  autoFocus?: boolean;
}

function nuevaSesion() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Buscador de lugares de Google (Places). Al elegir uno entrega nombre, dirección,
 * ciudad, estado, teléfono y link de Maps para llenar el formulario de una vez.
 */
export default function BuscadorGoogle({ onSelect, placeholder = "Buscar en Google Maps…", inicial = "", className = "", autoFocus }: Props) {
  const [query, setQuery] = useState(inicial);
  const [sugerencias, setSugerencias] = useState<SugerenciaLugar[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sinConfigurar, setSinConfigurar] = useState(false);
  const sesion = useRef(nuevaSesion());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  async function buscar(q: string) {
    if (q.trim().length < 3) { setSugerencias([]); return; }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/lugares/autocompletar?q=${encodeURIComponent(q)}&sesion=${sesion.current}`);
      const d = await res.json();
      if (d.sinConfigurar) { setSinConfigurar(true); setSugerencias([]); return; }
      if (!res.ok) { setError(d.error ?? "Google no respondió."); return; }
      setSugerencias(d.sugerencias ?? []);
      setOpen(true);
    } catch {
      setError("Google no respondió.");
    } finally {
      setLoading(false);
    }
  }

  function handleInput(e: React.ChangeEvent<HTMLInputElement>) {
    const q = e.target.value;
    setQuery(q);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => buscar(q), 300);
  }

  async function elegir(s: SugerenciaLugar) {
    setOpen(false);
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/lugares/${encodeURIComponent(s.placeId)}?sesion=${sesion.current}`);
      const d = await res.json();
      if (!res.ok) { setError(d.error ?? "No se pudo traer el lugar."); return; }
      setQuery(d.lugar.nombre);
      onSelect(d.lugar as LugarGoogle);
    } catch {
      setError("No se pudo traer el lugar.");
    } finally {
      // Cada lugar elegido cierra la sesión de cobro; la siguiente búsqueda abre otra.
      sesion.current = nuevaSesion();
      setLoading(false);
    }
  }

  if (sinConfigurar) {
    return (
      <p className={`text-[11px] text-gray-600 ${className}`}>
        Buscador de Google sin configurar (falta GOOGLE_MAPS_API_KEY). Captura los datos a mano.
      </p>
    );
  }

  return (
    <div ref={ref} className={`relative ${className}`}>
      <div className="relative">
        <input
          type="text"
          value={query}
          onChange={handleInput}
          onFocus={() => sugerencias.length > 0 && setOpen(true)}
          placeholder={placeholder}
          autoFocus={autoFocus}
          className="w-full bg-[#1a1a1a] border border-[#B3985B]/40 rounded-lg pl-9 pr-8 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B]"
        />
        <Search strokeWidth={1.75} className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#B3985B]" />
        {loading && (
          <div className="absolute right-3 top-1/2 -translate-y-1/2">
            <div className="w-3 h-3 border border-[#B3985B] border-t-transparent rounded-full animate-spin" />
          </div>
        )}
      </div>
      {error && <p className="text-red-400 text-[11px] mt-1">{error}</p>}
      {open && sugerencias.length > 0 && (
        <div className="absolute z-[60] top-full mt-1 left-0 right-0 bg-[#0f0f0f] border border-[#2a2a2a] rounded-xl shadow-2xl overflow-hidden">
          {sugerencias.map((s) => (
            <button
              type="button"
              key={s.placeId}
              onClick={() => elegir(s)}
              className="w-full text-left px-4 py-2.5 hover:bg-[#1a1a1a] transition-colors border-b border-[#1a1a1a] last:border-0"
            >
              <p className="text-white text-sm truncate">{s.principal}</p>
              {s.secundario && <p className="text-gray-500 text-xs truncate">{s.secundario}</p>}
            </button>
          ))}
          <p className="px-4 py-1.5 text-[10px] text-gray-600 text-right">Resultados de Google</p>
        </div>
      )}
    </div>
  );
}
