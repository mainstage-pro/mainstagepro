// Ligas a Google Maps que sirven en cliente, servidor y PDFs. No llaman a ninguna
// API: arman URLs públicas de Maps (no requieren key).

/** Lo que devuelve el buscador de Google al elegir un lugar. */
export interface LugarGoogle {
  placeId: string;
  nombre: string;
  direccion: string | null;
  ciudad: string | null;
  estado: string | null;
  telefono: string | null;
  lat: number | null;
  lng: number | null;
  linkMaps: string;
}

export interface SugerenciaLugar {
  placeId: string;
  principal: string;
  secundario: string;
}

interface Ubicable {
  linkMaps?: string | null;
  direccion?: string | null;
  nombre?: string | null;
  ciudad?: string | null;
}

function textoBusqueda(u: Ubicable): string | null {
  // La dirección completa ya trae la ciudad; el nombre ayuda cuando no hay dirección.
  const partes = u.direccion?.trim()
    ? [u.nombre, u.direccion]
    : [u.nombre, u.ciudad];
  const t = partes.map((p) => p?.trim()).filter(Boolean).join(", ");
  return t || null;
}

function esUrl(s: string | null | undefined): s is string {
  return !!s && /^https?:\/\//i.test(s.trim());
}

/**
 * Liga para abrir el lugar en Google Maps: la capturada si existe, si no una
 * búsqueda por nombre + dirección. Null si no hay nada con qué ubicarlo.
 */
export function linkAbrirMaps(u: Ubicable): string | null {
  if (esUrl(u.linkMaps)) return u.linkMaps.trim();
  const q = textoBusqueda(u);
  return q ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}` : null;
}

/** Liga de "Cómo llegar" (abre la navegación en el teléfono). */
export function linkComoLlegar(u: Ubicable): string | null {
  const q = textoBusqueda(u);
  if (q) return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(q)}`;
  // Solo hay link capturado (ej. maps.app.goo.gl): abrirlo ya ofrece la ruta.
  return esUrl(u.linkMaps) ? u.linkMaps.trim() : null;
}
