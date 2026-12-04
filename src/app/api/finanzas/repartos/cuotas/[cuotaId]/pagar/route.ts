import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";

export async function POST(req: NextRequest, { params }: { params: Promise<{ cuotaId: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  const { cuotaId } = await params;
  const { cuentaId, metodoPago, fecha, monto: montoBody } = await req.json();

  const cuota = await prisma.cuotaReparto.findUnique({
    where: { id: cuotaId },
    include: { reparto: { include: { socio: true } } },
  });

  if (!cuota) return NextResponse.json({ error: "Cuota no encontrada" }, { status: 404 });
  if (cuota.estado === "PAGADO") return NextResponse.json({ error: "Ya está pagada" }, { status: 400 });

  // Monto a pagar: por defecto el total; se permite un abono parcial.
  const redondear = (n: number) => Math.round(n * 100) / 100;
  const monto = montoBody == null || montoBody === "" ? cuota.monto : redondear(Number(montoBody));
  if (!Number.isFinite(monto) || monto <= 0) {
    return NextResponse.json({ error: "El monto debe ser mayor a cero" }, { status: 400 });
  }
  if (monto > redondear(cuota.monto) + 0.001) {
    return NextResponse.json({ error: "El monto no puede ser mayor al pendiente de la cuota" }, { status: 400 });
  }
  const saldo = redondear(cuota.monto - monto);
  const esParcial = saldo > 0.009;

  await prisma.$transaction(async (tx) => {
    // Generar MovimientoFinanciero para registrar salida de dinero
    await tx.movimientoFinanciero.create({
      data: {
        tipo: "GASTO",
        fecha: fecha ? new Date(fecha) : new Date(),
        concepto: `${esParcial ? "Abono" : "Pago"} Cuota Reparto: ${cuota.reparto.beneficiario} — ${cuota.periodo}`,
        monto,
        cuentaOrigenId: cuentaId || null,
        metodoPago: metodoPago || "TRANSFERENCIA",
        notas: `Reparto: ${cuota.reparto.nombre}`,
        creadoPor: session.id,
      },
    });

    if (esParcial) {
      // Abono parcial: lo pagado queda como su propia cuota PAGADO del mismo
      // período y la original sigue PENDIENTE por el saldo. Así los reportes
      // (que suman por estado) cuadran sin columnas nuevas.
      await tx.cuotaReparto.create({
        data: { repartoId: cuota.repartoId, periodo: cuota.periodo, monto, estado: "PAGADO" },
      });
      await tx.cuotaReparto.update({
        where: { id: cuotaId },
        data: { monto: saldo },
      });
    } else {
      // Pago total: marcar cuota como PAGADO
      await tx.cuotaReparto.update({
        where: { id: cuotaId },
        data: { estado: "PAGADO" },
      });
    }
  });

  return NextResponse.json({ success: true, parcial: esParcial, saldo: esParcial ? saldo : 0 });
}
