import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { autocompletarLugar, PlacesSinConfigurar } from "@/lib/google-places";

// GET /api/lugares/autocompletar?q=hacienda jurica&sesion=<uuid>
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
  const sesion = req.nextUrl.searchParams.get("sesion") ?? undefined;
  if (q.length < 3) return NextResponse.json({ sugerencias: [] });

  try {
    const sugerencias = await autocompletarLugar(q, sesion);
    return NextResponse.json({ sugerencias });
  } catch (e) {
    if (e instanceof PlacesSinConfigurar) {
      return NextResponse.json({ error: "El buscador de Google no está configurado.", sinConfigurar: true }, { status: 503 });
    }
    console.error("[lugares/autocompletar]", e);
    return NextResponse.json({ error: "Google no respondió. Intenta de nuevo." }, { status: 502 });
  }
}
