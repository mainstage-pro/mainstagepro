// Revierte el pago en efectivo a Andrés Arroyo (ESG) del 25-nov-2026 ($22,400) que
// registró _apply-cxp-proveedores-efectivo-2026-11-25.mjs: el dinero no ha salido.
//
// - Borra sus 10 movimientos de Efectivo y los 8 abonos → Efectivo recupera $22,400.
// - Las 8 CxP vuelven a PENDIENTE (montoPagado 0). La consola de Celaya conserva la
//   compensación de $4,000 contra la CxC de los CDJ y queda PARCIAL con saldo $1,000.
// - Fee técnico ($2,000) y transporte ($1,200) de Cattaneo eran gastos sueltos sin
//   CxP: se convierten en 2 CxP PENDIENTES para no perder la deuda.
// Total pendiente con Andrés al terminar: $22,400.
// José Miguel, Edgar y Paulino (mismo script original) NO se tocan.
import fs from "fs";
import crypto from "crypto";
import { neon } from "@neondatabase/serverless";

const APPLY = process.argv.includes("--apply");
const env = Object.fromEntries(fs.readFileSync(".env.prod.backup", "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, "")]; }));
const u = new URL(env.DATABASE_URL); u.searchParams.delete("pgbouncer"); u.searchParams.delete("connection_limit");
console.log("HOST", u.host, APPLY ? "APPLY" : "DRY-RUN");
const sql = neon(u.toString());
const cid = () => "cm" + crypto.randomBytes(16).toString("hex").slice(0, 23);

const MARCA = "[cxp-proveedores-efectivo-2026-11-25]";
const NUEVA_MARCA = "[revertir-efectivo-arroyo-2026-11-25]";
const ARROYO = "cmnrqbpy2003sg1dd8thxf8nd";
const EFECTIVO = "cmnrpg65l000qzmizad7p3b1z";
const PRY154 = "cmvpl7j6u0002sge662xsmsub";
const FECHA_COMP = new Date("2026-11-25T23:00:00-06:00");
const AHORA = new Date();

const ya = await sql`SELECT count(*)::int n FROM cuentas_pagar WHERE notas LIKE ${"%" + NUEVA_MARCA + "%"}`;
if (ya[0].n) { console.log("Ya aplicado"); process.exit(0); }

const cxps = await sql`SELECT id, concepto, monto, "montoPagado", "montoCompensado", estado FROM cuentas_pagar
  WHERE "proveedorId"=${ARROYO} AND notas LIKE ${"%" + MARCA + "%"}`;
const cxpIds = cxps.map((c) => c.id);
const abonos = await sql`SELECT id, "cuentaPagarId", monto, "movimientoId" FROM abonos_pago WHERE "cuentaPagarId" = ANY(${cxpIds})`;
const movs = await sql`SELECT id, concepto, monto, "categoriaId", "proyectoId", "proveedorId" FROM movimientos_financieros
  WHERE notas LIKE ${"%" + MARCA + "%"} AND "cuentaOrigenId"=${EFECTIVO}
    AND ("proveedorId"=${ARROYO} OR ("proveedorId" IS NULL AND concepto ILIKE '%Andrés Arroyo%'))`;
const movIds = movs.map((m) => m.id);
const sueltos = movs.filter((m) => !m.proveedorId);

// ── Validaciones ────────────────────────────────────────────────────────────
const sum = (a, k) => a.reduce((s, x) => s + Number(x[k]), 0);
if (cxps.length !== 8) throw new Error(`Esperaba 8 CxP, hay ${cxps.length}`);
if (abonos.length !== 8 || sum(abonos, "monto") !== 19200) throw new Error(`Abonos inesperados: ${abonos.length} / ${sum(abonos, "monto")}`);
if (movs.length !== 10 || sum(movs, "monto") !== 22400) throw new Error(`Movimientos inesperados: ${movs.length} / ${sum(movs, "monto")}`);
if (sueltos.length !== 2 || sum(sueltos, "monto") !== 3200) throw new Error("Gastos sueltos inesperados");
if (abonos.some((a) => !movIds.includes(a.movimientoId))) throw new Error("Un abono apunta a un movimiento fuera del set");
if (cxps.some((c) => c.montoPagado !== sum(abonos.filter((a) => a.cuentaPagarId === c.id), "monto"))) throw new Error("montoPagado no cuadra con abonos");
// Nada más debe colgar de estos movimientos/abonos.
const otros = await sql`SELECT
  (SELECT count(*) FROM cuentas_pagar WHERE "movimientoId" = ANY(${movIds}))::int cxp,
  (SELECT count(*) FROM pagos_nomina WHERE "movimientoId" = ANY(${movIds}))::int nom,
  (SELECT count(*) FROM abonos WHERE "movimientoId" = ANY(${movIds}))::int ab,
  (SELECT count(*) FROM proyecto_personal WHERE "movimientoId" = ANY(${movIds}))::int pp,
  (SELECT count(*) FROM cuotas_pago WHERE "abonoPagoId" = ANY(${abonos.map((a) => a.id)}))::int cuotas`;
if (Object.values(otros[0]).some((n) => n)) throw new Error("Hay referencias externas: " + JSON.stringify(otros[0]));

const saldoEfectivo = async () => Number((await sql`SELECT
  coalesce(sum(CASE WHEN "cuentaDestinoId"=${EFECTIVO} THEN monto ELSE 0 END),0) - coalesce(sum(CASE WHEN "cuentaOrigenId"=${EFECTIVO} THEN monto ELSE 0 END),0) AS neto
  FROM movimientos_financieros WHERE "cuentaOrigenId"=${EFECTIVO} OR "cuentaDestinoId"=${EFECTIVO}`)[0].neto);
const antes = await saldoEfectivo();

// ── Plan ────────────────────────────────────────────────────────────────────
const q = [];
q.push(sql`DELETE FROM abonos_pago WHERE id = ANY(${abonos.map((a) => a.id)})`);
q.push(sql`DELETE FROM movimientos_financieros WHERE id = ANY(${movIds})`);
for (const c of cxps) {
  const comp = Number(c.montoCompensado);
  const estado = comp >= c.monto ? "LIQUIDADO" : comp > 0 ? "PARCIAL" : "PENDIENTE";
  q.push(sql`UPDATE cuentas_pagar SET "montoPagado"=0, "fechaPagoReal"=NULL, "cuentaOrigenId"=NULL, estado=${estado},
    notas=${MARCA + " " + NUEVA_MARCA + " pago en efectivo revertido: sigue pendiente"}, "updatedAt"=${AHORA} WHERE id=${c.id}`);
  console.log(estado.padEnd(9), "saldo", String(c.monto - comp).padStart(6), c.concepto);
}
for (const g of sueltos) {
  q.push(sql`INSERT INTO cuentas_pagar (id, "tipoAcreedor", "proveedorId", "proyectoId", "categoriaId", concepto, monto, "montoOriginal", "montoPagado", "montoCompensado", "fechaCompromiso", estado, notas, "updatedAt")
    VALUES (${cid()}, 'PROVEEDOR', ${ARROYO}, ${g.proyectoId ?? PRY154}, ${g.categoriaId}, ${g.concepto}, ${g.monto}, ${g.monto}, 0, 0, ${FECHA_COMP}, 'PENDIENTE', ${NUEVA_MARCA}, ${AHORA})`);
  console.log("NUEVA    ", "saldo", String(g.monto).padStart(6), g.concepto);
}
const pendiente = cxps.reduce((s, c) => s + c.monto - Number(c.montoCompensado), 0) + sum(sueltos, "monto");
console.log("\nPendiente con Andrés tras revertir:", pendiente, "· Efectivo antes:", antes, "→ esperado", antes + 22400);
if (pendiente !== 22400) throw new Error("El pendiente no cuadra con 22,400");

if (!APPLY) { console.log("DRY-RUN: nada escrito. Corre con --apply."); process.exit(0); }
await sql.transaction(q);
console.log("APLICADO", q.length, "sentencias");

// ── Verificación ────────────────────────────────────────────────────────────
const despues = await saldoEfectivo();
console.log("Efectivo después:", despues, "· diferencia:", despues - antes);
console.table(await sql`SELECT concepto, monto, "montoPagado", "montoCompensado", estado FROM cuentas_pagar
  WHERE "proveedorId"=${ARROYO} AND estado <> 'LIQUIDADO' ORDER BY "createdAt"`);
console.log(await sql`SELECT sum(monto - "montoPagado" - "montoCompensado") saldo FROM cuentas_pagar WHERE "proveedorId"=${ARROYO} AND estado <> 'LIQUIDADO'`);
