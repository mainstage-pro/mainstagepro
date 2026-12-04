import { NextRequest, NextResponse } from "next/server";
import { generarPeriodosGastosRecurrentes } from "@/lib/gastos-recurrentes";

// Genera los periodos (y su CxP) de los gastos recurrentes activos con hasta
// 30 días de anticipación. Antes solo corría al dar de alta un gasto nuevo, así
// que los meses siguientes nunca aparecían. Es idempotente: un periodo que ya
// existe se ignora.
export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization");
  if (auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const resultados = await generarPeriodosGastosRecurrentes();
  return NextResponse.json({ ok: true, ...resultados });
}
