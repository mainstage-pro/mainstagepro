import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { detalleLugar, PlacesSinConfigurar } from "@/lib/google-places";

// GET /api/lugares/<placeId>?sesion=<uuid> → nombre, dirección, ciudad, estado, teléfono, link de Maps
export async function GET(req: NextRequest, { params }: { params: Promise<{ placeId: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  const { placeId } = await params;
  const sesion = req.nextUrl.searchParams.get("sesion") ?? undefined;

  try {
    const lugar = await detalleLugar(placeId, sesion);
    return NextResponse.json({ lugar });
  } catch (e) {
    if (e instanceof PlacesSinConfigurar) {
      return NextResponse.json({ error: "El buscador de Google no está configurado.", sinConfigurar: true }, { status: 503 });
    }
    console.error("[lugares/detalle]", e);
    return NextResponse.json({ error: "Google no respondió. Intenta de nuevo." }, { status: 502 });
  }
}
