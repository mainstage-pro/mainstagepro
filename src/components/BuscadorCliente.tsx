"use client";

import { useEffect, useRef, useState } from "react";

export interface ClienteEncontrado {
  id: string;
  nombre: string;
  empresa: string | null;
  telefono: string | null;
}

// Busca clientes en el servidor mientras se escribe. No usa una lista precargada:
// /api/clientes sin `q` corta en 200 por orden alfabético, y quien quede fuera
// del corte (o se haya registrado después de abrir la página) no aparecería.
export function BuscadorCliente({
  excluirId,
  onElegir,
  disabled = false,
}: {
  excluirId?: string;
  onElegir: (cliente: ClienteEncontrado) => void;
  disabled?: boolean;
}) {
  const [q, setQ] = useState("");
  const [resultados, setResultados] = useState<ClienteEncontrado[]>([]);
  const [buscando, setBuscando] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const texto = q.trim();
    if (texto.length < 2) {
      setResultados([]);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setBuscando(true);
      try {
        const res = await fetch(`/api/clientes?q=${encodeURIComponent(texto)}&limit=30`, { signal: ctrl.signal });
        if (!res.ok) return;
        const d = await res.json();
        setResultados(((d.clientes ?? []) as ClienteEncontrado[]).filter((c) => c.id !== excluirId));
      } catch {
        /* abortado o error de red */
      } finally {
        if (!ctrl.signal.aborted) setBuscando(false);
      }
    }, 250);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q, excluirId]);

  const texto = q.trim();

  return (
    <div className="space-y-1">
      <input
        ref={inputRef}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        disabled={disabled}
        placeholder="Escribe nombre, empresa o teléfono…"
        className="w-full bg-[#1a1a1a] border border-[#333] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#B3985B] disabled:opacity-50"
      />
      {texto.length >= 2 && (
        <div className="max-h-60 overflow-y-auto rounded-lg border border-[#222] bg-[#111]">
          {buscando && resultados.length === 0 ? (
            <p className="px-3 py-2 text-xs text-gray-500">Buscando…</p>
          ) : resultados.length === 0 ? (
            <p className="px-3 py-2 text-xs text-gray-500">Sin resultados para “{texto}”.</p>
          ) : (
            resultados.map((c) => (
              <button
                key={c.id}
                type="button"
                disabled={disabled}
                onClick={() => onElegir(c)}
                className="block w-full text-left px-3 py-2 hover:bg-[#1a1a1a] transition-colors disabled:opacity-50"
              >
                <span className="text-sm text-white">{c.nombre}</span>
                {(c.empresa || c.telefono) && (
                  <span className="block text-[11px] text-gray-500">
                    {[c.empresa, c.telefono].filter(Boolean).join(" · ")}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
