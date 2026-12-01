// Google Places API (New), solo del lado del servidor: la API key nunca llega al
// navegador. El cliente pide sugerencias y detalle a /api/lugares/*.
//
// Variable de entorno: GOOGLE_MAPS_API_KEY (Places API (New) habilitada).
// Se usa sessionToken para que autocompletar + detalle se cobren como una sola
// sesión de búsqueda.

import type { LugarGoogle, SugerenciaLugar } from "@/lib/maps";

const BASE = "https://places.googleapis.com/v1";

export class PlacesSinConfigurar extends Error {
  constructor() {
    super("Falta GOOGLE_MAPS_API_KEY en el entorno.");
  }
}

function apiKey(): string {
  const key = process.env.GOOGLE_MAPS_API_KEY?.trim();
  if (!key) throw new PlacesSinConfigurar();
  return key;
}

export async function autocompletarLugar(texto: string, sesion?: string): Promise<SugerenciaLugar[]> {
  const res = await fetch(`${BASE}/places:autocomplete`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey() },
    body: JSON.stringify({
      input: texto,
      languageCode: "es",
      regionCode: "mx",
      ...(sesion ? { sessionToken: sesion } : {}),
    }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Places autocomplete ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as {
    suggestions?: {
      placePrediction?: {
        placeId: string;
        text?: { text: string };
        structuredFormat?: { mainText?: { text: string }; secondaryText?: { text: string } };
      };
    }[];
  };
  return (data.suggestions ?? [])
    .map((s) => s.placePrediction)
    .filter((p): p is NonNullable<typeof p> => !!p?.placeId)
    .map((p) => ({
      placeId: p.placeId,
      principal: p.structuredFormat?.mainText?.text ?? p.text?.text ?? "",
      secundario: p.structuredFormat?.secondaryText?.text ?? "",
    }));
}

interface ComponenteDireccion {
  longText: string;
  shortText: string;
  types: string[];
}

export async function detalleLugar(placeId: string, sesion?: string): Promise<LugarGoogle> {
  const qs = new URLSearchParams({ languageCode: "es", regionCode: "mx" });
  if (sesion) qs.set("sessionToken", sesion);
  const res = await fetch(`${BASE}/places/${encodeURIComponent(placeId)}?${qs}`, {
    headers: {
      "X-Goog-Api-Key": apiKey(),
      "X-Goog-FieldMask":
        "id,displayName,formattedAddress,addressComponents,location,googleMapsUri,nationalPhoneNumber",
    },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Places details ${res.status}: ${await res.text()}`);
  const p = (await res.json()) as {
    id: string;
    displayName?: { text: string };
    formattedAddress?: string;
    addressComponents?: ComponenteDireccion[];
    location?: { latitude: number; longitude: number };
    googleMapsUri?: string;
    nationalPhoneNumber?: string;
  };

  const comp = (tipo: string) => p.addressComponents?.find((c) => c.types.includes(tipo))?.longText ?? null;

  return {
    placeId: p.id,
    nombre: p.displayName?.text ?? "",
    direccion: p.formattedAddress ?? null,
    ciudad: comp("locality") ?? comp("administrative_area_level_2"),
    estado: comp("administrative_area_level_1"),
    telefono: p.nationalPhoneNumber ?? null,
    lat: p.location?.latitude ?? null,
    lng: p.location?.longitude ?? null,
    linkMaps: p.googleMapsUri ?? `https://www.google.com/maps/place/?q=place_id:${p.id}`,
  };
}
