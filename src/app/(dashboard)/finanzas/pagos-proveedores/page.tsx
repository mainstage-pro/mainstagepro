"use client";

import { useCallback, useEffect, useState, useMemo } from "react";
import Link from "next/link";
import { FileText, MessageSquare, X, ArrowDownAZ, Calendar } from "lucide-react";
import ModalRegistrarPago, {
  type GrupoPago,
  type PagoCapturado,
} from "@/components/finanzas/ModalRegistrarPago";
import DatosBancariosAcreedor from "@/components/finanzas/DatosBancariosAcreedor";
import { fichaAcreedorHref, type DatosBancarios } from "@/lib/datos-bancarios";

// Espejo de "Pagos a personal", pero para todo lo que el proyecto le debe a
// alguien de fuera: lo rentado en preproducción, el imprevisto del día del
// evento y el gasto capturado a mano en finanzas.

interface Gasto {
  id: string;
  origen: "COORDINADO" | "IMPREVISTO" | "DIRECTO";
  proveedorEventoId: string | null;
  cuentaPagarId: string | null;
  acreedorKey: string;
  acreedorId: string | null;
  acreedorNombre: string;
  tipoAcreedor: string;
  concepto: string;
  unidades: number | null;
  monto: number;
  saldo: number;
  estado: "SIN_CXP" | "PENDIENTE" | "PARCIAL" | "PAGADO";
  solicitadoPor: string | null;
  fechaSolicitud: string | null;
  notas: string | null;
}

interface ProyectoCiclo {
  id: string;
  nombre: string;
  numeroProyecto: string | null;
  cliente: string;
  fechaEvento: string;
  presupuestoTerceros: number;
  /** Evento de un ciclo anterior: solo trae lo que sigue pendiente y ya vence. */
  arrastre: boolean;
  gastos: Gasto[];
}

interface Deuda {
  proyectoId: string;
  proyectoNombre: string;
  cuentaPagarId: string;
  concepto: string;
  monto: number;
  saldo: number;
  estado: Gasto["estado"];
}

interface SinCxP {
  proyectoId: string;
  proyectoNombre: string;
  proveedorEventoId: string;
  concepto: string;
  monto: number;
}

interface Acreedor {
  key: string;
  nombre: string;
  tipoAcreedor: string;
  acreedorId: string | null;
  datosBancarios: DatosBancarios | null;
  deudas: Deuda[];
  sinCxP: SinCxP[];
  porPagar: number;
  porFormalizar: number;
  todoPagado: boolean;
}

interface CicloData {
  ciclo: string;
  desde: string;
  hasta: string;
  proyectos: ProyectoCiclo[];
  cartera: Acreedor[];
  cuentas: { id: string; nombre: string; banco: string | null }[];
  proveedores: { id: string; nombre: string; empresa: string | null }[];
}

const ORIGEN_LABEL: Record<string, string> = {
  COORDINADO: "Coordinado en preproducción",
  IMPREVISTO: "Imprevisto del evento",
  DIRECTO: "Gasto directo",
};

const ORIGEN_COLOR: Record<string, string> = {
  COORDINADO: "text-[#B3985B]",
  IMPREVISTO: "text-orange-400",
  DIRECTO: "text-cyan-400",
};

const ORDEN_ORIGEN = ["COORDINADO", "IMPREVISTO", "DIRECTO"];

const TIPO_ACREEDOR_LABEL: Record<string, string> = {
  PROVEEDOR: "Proveedor",
  TECNICO: "Técnico",
  PERSONAL_INTERNO: "Mainstage",
  OTRO: "Otro",
  EMPRESA: "Empresa",
  SOCIO: "Socio",
};

const fmt = (n: number) =>
  new Intl.NumberFormat("es-MX", {
    style: "currency",
    currency: "MXN",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);

function fmtDate(iso: string, opts?: Intl.DateTimeFormatOptions) {
  return new Date(iso + "T12:00:00Z").toLocaleDateString("es-MX", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    ...opts,
  });
}

function cicloActual(): string {
  const d = new Date();
  const dow = d.getDay();
  d.setDate(d.getDate() + (dow <= 3 ? 3 - dow : 10 - dow));
  return d.toISOString().slice(0, 10);
}

function correrCiclo(iso: string, dias: number): string {
  const d = new Date(iso + "T12:00:00Z");
  d.setDate(d.getDate() + dias);
  return d.toISOString().slice(0, 10);
}

export default function PagosProveedoresPage() {
  const [ciclo, setCiclo] = useState(cicloActual);
  const [data, setData] = useState<CicloData | null>(null);
  const [loading, setLoading] = useState(true);
  const [pagoTarget, setPagoTarget] = useState<Acreedor[] | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [formalizando, setFormalizando] = useState<string | null>(null);

  // Ordenamiento: por evento o por nombre A-Z del proveedor
  const [modoOrden, setModoOrden] = useState<"evento" | "proveedor">("evento");
  const [ordenEventos, setOrdenEventos] = useState<"fecha" | "nombre">("fecha");

  // Estado para agregar proveedor / gasto a un proyecto
  const [addingGastoProyectoId, setAddingGastoProyectoId] = useState<string | null>(null);
  const [nuevoGastoForm, setNuevoGastoForm] = useState({
    proveedorId: "",
    concepto: "",
    origen: "COORDINADO" as "COORDINADO" | "IMPREVISTO",
    costoAcordado: "",
    unidades: "1",
    notas: "",
  });
  const [guardandoGasto, setGuardandoGasto] = useState(false);
  const [deletingGastoId, setDeletingGastoId] = useState<string | null>(null);

  async function guardarNuevoGasto(proyectoId: string) {
    if (!nuevoGastoForm.concepto.trim()) {
      alert("Ingresa al menos el concepto o servicio del gasto");
      return;
    }
    setGuardandoGasto(true);
    try {
      const selectedProv = data?.proveedores.find(p => p.id === nuevoGastoForm.proveedorId);
      const res = await fetch(`/api/proyectos/${proyectoId}/proveedores-evento`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tipoAcreedor: "PROVEEDOR",
          proveedorId: nuevoGastoForm.proveedorId || null,
          nombreProveedor: selectedProv ? (selectedProv.empresa || selectedProv.nombre) : "Sin proveedor",
          servicioEquipo: nuevoGastoForm.concepto.trim(),
          costoAcordado: nuevoGastoForm.costoAcordado ? parseFloat(nuevoGastoForm.costoAcordado) : null,
          unidades: nuevoGastoForm.unidades ? parseInt(nuevoGastoForm.unidades) : 1,
          imprevisto: nuevoGastoForm.origen === "IMPREVISTO",
          notas: nuevoGastoForm.notas?.trim() || null,
        }),
      });
      if (res.ok) {
        setAddingGastoProyectoId(null);
        setNuevoGastoForm({
          proveedorId: "",
          concepto: "",
          origen: "COORDINADO",
          costoAcordado: "",
          unidades: "1",
          notas: "",
        });
        await load();
      } else {
        const err = await res.json().catch(() => ({}));
        alert(err.error || "Error al agregar el gasto a proveedores");
      }
    } finally {
      setGuardandoGasto(false);
    }
  }

  async function handleDeleteGasto(gasto: Gasto, proyectoId: string) {
    if (!confirm(`¿Eliminar "${gasto.acreedorNombre} · ${gasto.concepto}" de este proyecto?`)) return;
    setDeletingGastoId(gasto.id);
    try {
      if (gasto.proveedorEventoId) {
        const res = await fetch(`/api/proyectos/${proyectoId}/proveedores-evento/${gasto.proveedorEventoId}`, {
          method: "DELETE",
        });
        if (!res.ok) throw new Error("Error al eliminar proveedorEvento");
      } else if (gasto.cuentaPagarId) {
        const res = await fetch(`/api/cuentas-pagar/${gasto.cuentaPagarId}`, {
          method: "DELETE",
        });
        if (!res.ok) throw new Error("Error al eliminar cuentaPagar");
      }
      await load();
    } catch (e) {
      console.error(e);
      alert("Error al eliminar el gasto del proyecto");
    } finally {
      setDeletingGastoId(null);
    }
  }

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetch(`/api/pagos-proveedores?ciclo=${ciclo}`);
    setData(await res.json());
    setLoading(false);
  }, [ciclo]);

  useEffect(() => {
    load();
  }, [load]);

  // Solo se ofrece pagar lo que ya es cuenta por pagar y trae saldo: lo que
  // todavía no se formalizó pasa primero por "Generar nota por pagar".
  function abrirModalPago(acreedores: Acreedor[]) {
    const conSaldo = acreedores
      .map((a) => ({ ...a, deudas: a.deudas.filter((d) => d.estado !== "PAGADO" && d.saldo > 0) }))
      .filter((a) => a.deudas.length > 0);
    if (!conSaldo.length) return;
    setPagoTarget(conSaldo);
  }

  const grupos: GrupoPago[] = (pagoTarget ?? []).map((a) => ({
    id: a.key,
    titulo: a.nombre,
    datosBancarios: a.datosBancarios,
    fichaHref: fichaAcreedorHref(a.tipoAcreedor, a.acreedorId),
    lineas: a.deudas.map((d) => ({
      id: d.cuentaPagarId,
      etiqueta: d.proyectoNombre,
      detalle: d.concepto,
      monto: d.saldo,
    })),
  }));

  async function confirmarPago(pago: PagoCapturado) {
    if (!pagoTarget) return;
    setGuardando(true);
    try {
      // Un POST por acreedor: cada uno debe quedar con sus propios movimientos
      // en el ledger, aunque el pago se haya capturado de un jalón.
      for (const acreedor of pagoTarget) {
        const ids = pago.seleccion[acreedor.key] ?? [];
        if (!ids.length) continue;
        const total = pago.totalPorGrupo[acreedor.key] ?? 0;
        if (total <= 0) continue;

        const entradas =
          pagoTarget.length === 1
            ? pago.desembolsos
            : [{ ...pago.desembolsos[0], monto: total }];

        await fetch("/api/pagos-proveedores", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            cuentasPagarIds: ids,
            fecha: pago.fecha,
            notas: pago.notas,
            entradas,
          }),
        });
      }
      setPagoTarget(null);
      await load();
    } finally {
      setGuardando(false);
    }
  }

  async function formalizar(acreedor: Acreedor) {
    if (!acreedor.sinCxP.length) return;
    setFormalizando(acreedor.key);
    try {
      await fetch("/api/pagos-proveedores/cxp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proveedorEventoIds: acreedor.sinCxP.map((s) => s.proveedorEventoId) }),
      });
      await load();
    } finally {
      setFormalizando(null);
    }
  }

  const proyectos = data?.proyectos ?? [];
  const cartera = data?.cartera ?? [];
  const totalPresupuesto = proyectos.reduce((s, p) => s + p.presupuestoTerceros, 0);
  const totalGasto = proyectos.reduce((s, p) => s + p.gastos.reduce((ss, g) => ss + g.monto, 0), 0);
  const totalPorPagar = cartera.reduce((s, a) => s + a.porPagar, 0);
  const totalPorFormalizar = cartera.reduce((s, a) => s + a.porFormalizar, 0);
  const totalPagado = Math.round((totalGasto - totalPorPagar - totalPorFormalizar) * 100) / 100;

  const proyectosOrdenados = useMemo(() => {
    const list = [...(data?.proyectos ?? [])];
    if (ordenEventos === "nombre") {
      list.sort((a, b) => a.nombre.localeCompare(b.nombre));
    } else {
      list.sort((a, b) => (a.fechaEvento || "").localeCompare(b.fechaEvento || ""));
    }
    return list;
  }, [data, ordenEventos]);

  interface ProveedorGastoItem {
    gasto: Gasto;
    proyectoId: string;
    proyectoNombre: string;
    proyectoCliente: string;
    fechaEvento: string;
  }

  interface ProveedorGroupItem {
    key: string;
    nombre: string;
    tipoAcreedor: string;
    acreedorId: string | null;
    datosBancarios: DatosBancarios | null;
    acreedor?: Acreedor;
    porPagar: number;
    porFormalizar: number;
    todoPagado: boolean;
    gastos: ProveedorGastoItem[];
  }

  const proveedorGroups = useMemo<ProveedorGroupItem[]>(() => {
    if (!data) return [];

    const map = new Map<string, ProveedorGroupItem>();

    for (const p of data.proyectos) {
      for (const g of p.gastos) {
        const key = g.acreedorKey || "__sin_proveedor__";
        if (!map.has(key)) {
          const acreedor = data.cartera.find((c) => c.key === key);
          map.set(key, {
            key,
            nombre: g.acreedorNombre || (acreedor ? acreedor.nombre : "Sin proveedor"),
            tipoAcreedor: g.tipoAcreedor || (acreedor ? acreedor.tipoAcreedor : "OTRO"),
            acreedorId: g.acreedorId || (acreedor ? acreedor.acreedorId : null),
            datosBancarios: acreedor?.datosBancarios ?? null,
            acreedor,
            porPagar: acreedor ? acreedor.porPagar : 0,
            porFormalizar: acreedor ? acreedor.porFormalizar : 0,
            todoPagado: acreedor ? acreedor.todoPagado : false,
            gastos: [],
          });
        }
        map.get(key)!.gastos.push({
          gasto: g,
          proyectoId: p.id,
          proyectoNombre: p.nombre,
          proyectoCliente: p.cliente,
          fechaEvento: p.fechaEvento,
        });
      }
    }

    // Asegurar que si un acreedor está en la cartera semanal también tenga su grupo
    for (const a of data.cartera) {
      if (!map.has(a.key)) {
        map.set(a.key, {
          key: a.key,
          nombre: a.nombre,
          tipoAcreedor: a.tipoAcreedor,
          acreedorId: a.acreedorId,
          datosBancarios: a.datosBancarios,
          acreedor: a,
          porPagar: a.porPagar,
          porFormalizar: a.porFormalizar,
          todoPagado: a.todoPagado,
          gastos: [],
        });
      }
    }

    const items = Array.from(map.values());

    items.sort((a, b) => {
      if (a.key === "__sin_proveedor__") return 1;
      if (b.key === "__sin_proveedor__") return -1;
      return a.nombre.localeCompare(b.nombre);
    });

    return items;
  }, [data]);

  return (
    <div className="p-4 md:p-6 max-w-[1600px] mx-auto space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="ms-h1">Pagos a Proveedores</h1>
          <p className="ms-subtitle mt-0.5">Rentas, imprevistos y gastos del evento · ciclo semanal</p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          {/* Botón de ordenar por evento / nombre A-Z del proveedor */}
          <div className="flex items-center gap-1 bg-[#141414] border border-[#2a2a2a] rounded-lg p-1">
            <button
              type="button"
              onClick={() => setModoOrden("evento")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                modoOrden === "evento"
                  ? "bg-[#B3985B] text-black font-semibold shadow-sm"
                  : "text-gray-400 hover:text-white"
              }`}
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>Por evento</span>
            </button>
            <button
              type="button"
              onClick={() => setModoOrden("proveedor")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                modoOrden === "proveedor"
                  ? "bg-[#B3985B] text-black font-semibold shadow-sm"
                  : "text-gray-400 hover:text-white"
              }`}
            >
              <ArrowDownAZ className="w-3.5 h-3.5" />
              <span>Nombre A-Z proveedor</span>
            </button>
          </div>

          <div className="flex items-center gap-2 ms-card px-3 py-2">
            <button
              onClick={() => setCiclo(correrCiclo(ciclo, -7))}
              className="text-gray-400 hover:text-white px-1 transition-colors"
            >
              ‹
            </button>
            <div className="text-center">
              <p className="text-xs text-gray-500">Ciclo de pago</p>
              <input
                type="date"
                value={ciclo}
                onChange={(e) => setCiclo(e.target.value)}
                className="bg-transparent text-white text-sm font-semibold focus:outline-none text-center"
              />
            </div>
            <button
              onClick={() => setCiclo(correrCiclo(ciclo, 7))}
              className="text-gray-400 hover:text-white px-1 transition-colors"
            >
              ›
            </button>
          </div>
        </div>
      </div>

      {data && !loading && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="ms-stat-card">
            <p className="text-xs text-gray-500 uppercase tracking-wider mb-1">Proyectos</p>
            <p className="ms-h1">{proyectos.length}</p>
            <p className="text-xs text-gray-600 mt-0.5">
              {fmtDate(data.desde, { weekday: undefined })} – {fmtDate(data.hasta, { weekday: undefined })}
            </p>
          </div>
          <div className="ms-stat-card">
            <p className="text-xs text-gray-500 uppercase tracking-wider mb-1">Presupuesto terceros</p>
            <p className="ms-h1">{fmt(totalPresupuesto)}</p>
            <p className="text-xs text-gray-600 mt-0.5">cotizado</p>
          </div>
          <div className="ms-stat-card">
            <p className="text-xs text-gray-500 uppercase tracking-wider mb-1">Gasto real</p>
            <p className={`text-2xl font-bold ${totalGasto > totalPresupuesto ? "text-red-400" : "text-[#B3985B]"}`}>
              {fmt(totalGasto)}
            </p>
            <p className={`text-xs mt-0.5 ${totalGasto > totalPresupuesto ? "text-red-500" : "text-gray-600"}`}>
              {totalPresupuesto > 0
                ? `${Math.round((totalGasto / totalPresupuesto) * 100)}% del presupuesto`
                : "sin presupuesto"}
            </p>
          </div>
          <div className="ms-stat-card">
            <p className="text-xs text-gray-500 uppercase tracking-wider mb-1">Por pagar</p>
            <p className="text-2xl font-bold text-yellow-400">{fmt(totalPorPagar)}</p>
            {totalPorFormalizar > 0 && (
              <p className="text-xs text-orange-400 mt-0.5">{fmt(totalPorFormalizar)} sin formalizar</p>
            )}
            {totalPorFormalizar === 0 && totalPagado > 0 && (
              <p className="text-xs text-green-500 mt-0.5">{fmt(totalPagado)} ya pagado</p>
            )}
          </div>
        </div>
      )}

      {loading && <div className="text-center py-16 text-gray-500">Cargando ciclo...</div>}

      {!loading && data && proyectos.length === 0 && (
        <div className="ms-card p-10 text-center">
          <p className="text-gray-400 text-sm">No hay gastos a proveedores en este ciclo</p>
          <p className="text-gray-600 text-xs mt-1">
            {fmtDate(data.desde)} al {fmtDate(data.hasta)}
          </p>
        </div>
      )}

      {!loading && data && proyectos.length > 0 && (
        <div className="grid grid-cols-1 xl:grid-cols-[1fr_420px] gap-6 items-start">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <h2 className="text-sm font-semibold text-[#B3985B] uppercase tracking-wider">
                {modoOrden === "evento" ? "Desglose por proyecto" : "Desglose por proveedor (Nombre A-Z)"}
              </h2>
              {modoOrden === "evento" ? (
                <div className="flex items-center gap-1 bg-[#141414] border border-[#222] rounded-lg p-0.5 text-[11px]">
                  <span className="text-gray-500 px-2 font-medium">Ordenar eventos:</span>
                  <button
                    type="button"
                    onClick={() => setOrdenEventos("fecha")}
                    className={`px-2 py-0.5 rounded transition-colors ${ordenEventos === "fecha" ? "bg-[#222] text-white font-medium" : "text-gray-400 hover:text-gray-200"}`}
                  >
                    Por fecha
                  </button>
                  <button
                    type="button"
                    onClick={() => setOrdenEventos("nombre")}
                    className={`px-2 py-0.5 rounded transition-colors ${ordenEventos === "nombre" ? "bg-[#222] text-white font-medium" : "text-gray-400 hover:text-gray-200"}`}
                  >
                    A-Z
                  </button>
                </div>
              ) : (
                <span className="text-xs text-gray-500">
                  {proveedorGroups.length} proveedor{proveedorGroups.length !== 1 ? "es" : ""} registrado{proveedorGroups.length !== 1 ? "s" : ""}
                </span>
              )}
            </div>

            {modoOrden === "evento" ? (
              proyectosOrdenados.map((p) => {
              const total = p.gastos.reduce((s, g) => s + g.monto, 0);
              const sinFormalizar = p.gastos.filter((g) => g.estado === "SIN_CXP" && g.monto > 0).length;
              const sinMonto = p.gastos.filter((g) => g.monto <= 0).length;
              const diff = total - p.presupuestoTerceros;

              const porOrigen = new Map<string, Gasto[]>();
              for (const g of p.gastos) {
                if (!porOrigen.has(g.origen)) porOrigen.set(g.origen, []);
                porOrigen.get(g.origen)!.push(g);
              }
              const origenes = ORDEN_ORIGEN.filter((o) => porOrigen.has(o));

              return (
                <div key={p.id} className="ms-table-wrapper">
                  <div className="px-5 py-3 bg-[#1a1a1a] flex items-center justify-between gap-3 flex-wrap">
                    <div>
                      <Link
                        href={`/proyectos/${p.id}`}
                        className="text-white font-semibold hover:text-[#B3985B] transition-colors text-sm"
                      >
                        {p.nombre}
                      </Link>
                      <p className="text-gray-500 text-xs">
                        {p.cliente} · {fmtDate(p.fechaEvento, { weekday: "long", day: "numeric", month: "long" })}
                      </p>
                      {p.arrastre && (
                        <p className="text-[11px] text-red-400 mt-0.5">
                          Evento de un ciclo anterior · solo lo pendiente que ya vence
                        </p>
                      )}
                    </div>
                    <div className="text-right">
                      {p.presupuestoTerceros > 0 && (
                        <p className="text-xs text-gray-500">
                          Presupuesto: <span className="text-gray-300">{fmt(p.presupuestoTerceros)}</span>
                        </p>
                      )}
                      {sinFormalizar > 0 && <p className="text-xs text-orange-400">{sinFormalizar} sin formalizar</p>}
                      {sinMonto > 0 && <p className="text-xs text-yellow-500">{sinMonto} sin costo</p>}
                    </div>
                  </div>

                  {p.gastos.length === 0 ? (
                    <p className="text-gray-600 text-xs text-center py-4">Sin gastos registrados</p>
                  ) : (
                    <div>
                      <div className="grid grid-cols-[1fr_1fr_90px_100px_72px_32px] gap-2 px-4 py-1.5 border-b border-[#0d0d0d]">
                        {["Proveedor", "Concepto", "Origen", "Monto", "Estado", ""].map((h, i) => (
                          <p key={i} className="text-[10px] text-gray-600 uppercase tracking-wider font-semibold">
                            {h}
                          </p>
                        ))}
                      </div>

                      {origenes.map((origen) => {
                        const rawFilas = porOrigen.get(origen)!;
                        // Ordenar renglones de la A a la Z por nombre del proveedor
                        const filas = [...rawFilas].sort((a, b) => {
                          const aName = a.acreedorNombre || "";
                          const bName = b.acreedorNombre || "";
                          if (!aName && bName) return 1;
                          if (aName && !bName) return -1;
                          return aName.localeCompare(bName);
                        });
                        return (
                          <div key={origen}>
                            <div className="px-4 py-1 bg-[#0d0d0d] flex items-center gap-2">
                              <span
                                className={`text-[10px] font-semibold uppercase tracking-wider ${ORIGEN_COLOR[origen]}`}
                              >
                                {ORIGEN_LABEL[origen]}
                              </span>
                              <div className="ml-auto flex items-center gap-2">
                                <span className="text-[10px] text-gray-600">
                                  {filas.length} renglón{filas.length !== 1 ? "es" : ""}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAddingGastoProyectoId(p.id);
                                    setNuevoGastoForm(f => ({ ...f, origen: origen === "IMPREVISTO" ? "IMPREVISTO" : "COORDINADO" }));
                                  }}
                                  className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[#B3985B]/20 text-[#B3985B] hover:bg-[#B3985B] hover:text-black transition-colors"
                                >
                                  + Agregar gasto
                                </button>
                              </div>
                            </div>

                            {filas.map((g) => (
                              <EditableGastoRow 
                                key={g.id} 
                                gasto={g} 
                                proveedores={data?.proveedores ?? []} 
                                proyectoId={p.id} 
                                onUpdate={load}
                                onDelete={handleDeleteGasto}
                                isDeleting={deletingGastoId === g.id}
                              />
                            ))}

                            <div className="px-4 py-1.5 bg-[#0a0a0a] border-b border-[#0d0d0d] flex items-center justify-between group hover:bg-[#111] transition-colors">
                              <span className="text-[11px] text-gray-600 group-hover:text-gray-400 transition-colors">
                                ¿Falta registrar un gasto de {ORIGEN_LABEL[origen]?.toLowerCase() || origen}?
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setAddingGastoProyectoId(p.id);
                                  setNuevoGastoForm(f => ({ ...f, origen: origen === "IMPREVISTO" ? "IMPREVISTO" : "COORDINADO" }));
                                }}
                                className="text-xs text-[#B3985B] hover:text-[#c9a96a] font-medium flex items-center gap-1 transition-colors"
                              >
                                + Agregar gasto a este origen
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="px-5 py-3 bg-[#0d0d0d] flex items-center justify-between gap-4 flex-wrap">
                    <div className="flex gap-4 text-xs">
                      <span className="text-gray-500">
                        Total terceros: <span className="text-white font-semibold">{fmt(total)}</span>
                      </span>
                      {p.presupuestoTerceros > 0 && (
                        <span
                          className={`${Math.abs(diff) < 1 ? "text-gray-500" : diff > 0 ? "text-red-400" : "text-green-400"}`}
                        >
                          {diff > 0
                            ? `+${fmt(diff)} sobre presupuesto`
                            : diff < 0
                              ? `${fmt(diff)} bajo presupuesto`
                              : "= presupuesto"}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setNuevoGastoForm({
                            proveedorId: "",
                            concepto: "",
                            origen: "COORDINADO",
                            costoAcordado: "",
                            unidades: "1",
                            notas: "",
                          });
                          setAddingGastoProyectoId(addingGastoProyectoId === p.id ? null : p.id);
                        }}
                        className="text-xs text-[#B3985B] hover:text-white transition-colors font-medium flex items-center gap-1"
                      >
                        <span>+</span> Agregar proveedor / gasto
                      </button>
                      <Link
                        href={`/proyectos/${p.id}`}
                        className="text-xs text-gray-600 hover:text-[#B3985B] transition-colors"
                      >
                        Ver proyecto →
                      </Link>
                    </div>
                  </div>

                  {/* Formulario inline para agregar proveedor / gasto */}
                  {addingGastoProyectoId === p.id && (
                    <div className="p-4 bg-[#141414] border-t border-[#222] space-y-3">
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-semibold text-[#B3985B] uppercase tracking-wider">
                          Nuevo gasto / proveedor para {p.nombre}
                        </p>
                        <button
                          type="button"
                          onClick={() => setAddingGastoProyectoId(null)}
                          className="text-gray-500 hover:text-white text-xs"
                        >
                          ✕ Cerrar
                        </button>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                        <div>
                          <label className="text-[10px] text-gray-500 uppercase tracking-wide block mb-1">Proveedor / Acreedor</label>
                          <select
                            value={nuevoGastoForm.proveedorId}
                            onChange={e => setNuevoGastoForm(f => ({ ...f, proveedorId: e.target.value }))}
                            className="w-full bg-[#1a1a1a] border border-[#333] text-white text-xs rounded px-2 py-1.5 focus:outline-none focus:border-[#B3985B]"
                          >
                            <option value="">Sin proveedor específico</option>
                            {data?.proveedores.map(prov => (
                              <option key={prov.id} value={prov.id}>{prov.empresa || prov.nombre}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="text-[10px] text-gray-500 uppercase tracking-wide block mb-1">Concepto / Servicio</label>
                          <input
                            type="text"
                            value={nuevoGastoForm.concepto}
                            onChange={e => setNuevoGastoForm(f => ({ ...f, concepto: e.target.value }))}
                            placeholder="Ej. Renta de microfonía, Flete..."
                            className="w-full bg-[#1a1a1a] border border-[#333] text-white text-xs rounded px-2 py-1.5 focus:outline-none focus:border-[#B3985B]"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] text-gray-500 uppercase tracking-wide block mb-1">Origen</label>
                          <select
                            value={nuevoGastoForm.origen}
                            onChange={e => setNuevoGastoForm(f => ({ ...f, origen: e.target.value as "COORDINADO" | "IMPREVISTO" }))}
                            className="w-full bg-[#1a1a1a] border border-[#333] text-white text-xs rounded px-2 py-1.5 focus:outline-none focus:border-[#B3985B]"
                          >
                            <option value="COORDINADO">Coordinado en preproducción</option>
                            <option value="IMPREVISTO">Imprevisto del evento</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[10px] text-gray-500 uppercase tracking-wide block mb-1">Costo acordado ($)</label>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={nuevoGastoForm.costoAcordado}
                            onChange={e => setNuevoGastoForm(f => ({ ...f, costoAcordado: e.target.value }))}
                            placeholder="0.00"
                            className="w-full bg-[#1a1a1a] border border-[#333] text-white text-xs rounded px-2 py-1.5 focus:outline-none focus:border-[#B3985B]"
                          />
                        </div>
                        <div className="md:col-span-4">
                          <label className="text-[10px] text-gray-500 uppercase tracking-wide block mb-1">Notas internas (opcional)</label>
                          <input
                            type="text"
                            value={nuevoGastoForm.notas}
                            onChange={e => setNuevoGastoForm(f => ({ ...f, notas: e.target.value }))}
                            placeholder="Ej. Flete incluido, pagar al entregar, etc..."
                            className="w-full bg-[#1a1a1a] border border-[#333] text-white text-xs rounded px-2 py-1.5 focus:outline-none focus:border-[#B3985B]"
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setAddingGastoProyectoId(null)}
                          className="px-3 py-1.5 rounded text-xs text-gray-400 hover:text-white"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={() => guardarNuevoGasto(p.id)}
                          disabled={guardandoGasto || !nuevoGastoForm.concepto.trim()}
                          className="px-4 py-1.5 rounded bg-[#B3985B] hover:bg-[#c9a96a] text-black font-semibold text-xs disabled:opacity-50 transition-colors"
                        >
                          {guardandoGasto ? "Guardando..." : "Guardar gasto"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          ) : (
            /* ── Vista por Proveedor (Nombre A-Z) ── */
            proveedorGroups.map((g) => {
              return (
                <div key={g.key} className="ms-table-wrapper">
                  <div className="px-5 py-3 bg-[#1a1a1a] flex items-center justify-between gap-3 flex-wrap border-b border-[#222]">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className={`text-base font-semibold truncate ${g.key === "__sin_proveedor__" ? "text-yellow-500 italic" : "text-white"}`}>
                          {g.nombre}
                        </p>
                        <span className="text-[10px] text-gray-500 px-1.5 py-0.5 rounded bg-[#222]">
                          {TIPO_ACREEDOR_LABEL[g.tipoAcreedor] ?? g.tipoAcreedor}
                        </span>
                        <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                          g.todoPagado
                            ? "bg-green-900/30 text-green-400"
                            : g.porPagar > 0
                            ? "bg-yellow-900/20 text-yellow-500"
                            : "bg-orange-900/20 text-orange-400"
                        }`}>
                          {g.todoPagado ? "✓ Pagado" : g.porPagar > 0 ? "Por pagar" : "Sin formalizar"}
                        </span>
                      </div>
                      <p className="text-gray-500 text-xs mt-0.5">
                        {g.gastos.length} gasto{g.gastos.length !== 1 ? "s" : ""} en {new Set(g.gastos.map(x => x.proyectoId)).size} evento{new Set(g.gastos.map(x => x.proyectoId)).size !== 1 ? "s" : ""}
                      </p>
                    </div>

                    <div className="flex items-center gap-3">
                      <p className={`text-lg font-bold ${g.todoPagado ? "text-green-400" : "text-[#B3985B]"}`}>
                        {fmt(g.porPagar + g.porFormalizar)}
                      </p>
                      {g.acreedor && g.porPagar > 0 && (
                        <button
                          onClick={() => abrirModalPago([g.acreedor!])}
                          className="px-3 py-1.5 rounded-lg bg-[#B3985B] hover:bg-[#c9a96a] text-black text-xs font-semibold transition-colors"
                        >
                          Registrar pago · {fmt(g.porPagar)}
                        </button>
                      )}
                      {g.acreedor && g.porFormalizar > 0 && (
                        <button
                          onClick={() => formalizar(g.acreedor!)}
                          disabled={formalizando === g.acreedor.key}
                          className="px-2.5 py-1.5 rounded-lg border border-[#333] hover:border-[#B3985B]/40 text-gray-400 hover:text-[#B3985B] text-xs transition-colors disabled:opacity-40 inline-flex items-center gap-1.5"
                        >
                          {formalizando === g.acreedor.key ? "..." : <><FileText strokeWidth={1.75} className="w-3.5 h-3.5" /> Formalizar · {fmt(g.porFormalizar)}</>}
                        </button>
                      )}
                    </div>
                  </div>

                  {g.datosBancarios && (
                    <div className="px-5 py-2 bg-[#121212] border-b border-[#1c1c1c]">
                      <DatosBancariosAcreedor
                        datos={g.datosBancarios}
                        nombre={g.nombre}
                        fichaHref={fichaAcreedorHref(g.tipoAcreedor, g.acreedorId)}
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-[1fr_1fr_90px_100px_72px_32px] gap-2 px-4 py-1.5 border-b border-[#0d0d0d]">
                    {["Evento", "Concepto", "Origen", "Monto", "Estado", ""].map((h, i) => (
                      <p key={i} className="text-[10px] text-gray-600 uppercase tracking-wider font-semibold">
                        {h}
                      </p>
                    ))}
                  </div>

                  {g.gastos.length === 0 ? (
                    <p className="text-gray-600 text-xs text-center py-4">Sin gastos registrados en este ciclo</p>
                  ) : (
                    g.gastos.map(({ gasto, proyectoId, proyectoNombre, proyectoCliente }) => (
                      <EditableGastoRow
                        key={gasto.id}
                        gasto={gasto}
                        proveedores={data?.proveedores ?? []}
                        proyectoId={proyectoId}
                        onUpdate={load}
                        onDelete={handleDeleteGasto}
                        isDeleting={deletingGastoId === gasto.id}
                        showEventoInsteadOfAcreedor={true}
                        proyectoNombre={proyectoNombre}
                        proyectoCliente={proyectoCliente}
                      />
                    ))
                  )}
                </div>
              );
            })
          )}
          </div>

          {/* ── Right Column ── */}
          {modoOrden === "evento" ? (
            /* ── Cartera de la semana ── */
            <div className="ms-table-wrapper sticky top-6">
              <div className="px-5 py-3 bg-[#1a1a1a] border-b border-[#222]">
                <p className="text-sm font-semibold text-[#B3985B] uppercase tracking-wider">Cartera de la semana</p>
                <p className="text-xs text-gray-600 mt-0.5">
                  {cartera.length} acreedor{cartera.length !== 1 ? "es" : ""}
                  {" · "}miércoles{" "}
                  {fmtDate(ciclo, { weekday: undefined, day: "numeric", month: "long", year: "numeric" })}
                </p>
              </div>

              {cartera.length === 0 ? (
                <p className="text-gray-600 text-sm text-center py-8">Sin acreedores en este ciclo</p>
              ) : (
                <div>
                  {cartera.map((a) => (
                    <div
                      key={a.key}
                      className={`border-b border-[#0d0d0d] last:border-0 ${a.todoPagado ? "opacity-60" : ""}`}
                    >
                      <div className="px-5 py-3">
                        <div className="flex items-center justify-between mb-2 gap-2">
                          <div className="min-w-0">
                            <p className="text-white text-sm font-medium truncate">{a.nombre}</p>
                            <p className="text-[10px] text-gray-600">
                              {TIPO_ACREEDOR_LABEL[a.tipoAcreedor] ?? a.tipoAcreedor}
                            </p>
                          </div>
                          <p className={`text-base font-bold shrink-0 ${a.todoPagado ? "text-green-400" : "text-[#B3985B]"}`}>
                            {fmt(a.porPagar + a.porFormalizar)}
                          </p>
                        </div>

                        <div className="space-y-0.5 mb-3">
                          {a.deudas.map((d) => (
                            <div key={d.cuentaPagarId} className="flex items-center justify-between gap-2">
                              <p className="text-xs text-gray-500 truncate">{d.proyectoNombre}</p>
                              <div className="flex items-center gap-2 shrink-0">
                                <p className="text-xs text-gray-300">{fmt(d.estado === "PAGADO" ? d.monto : d.saldo)}</p>
                                <span
                                  className={`text-[10px] px-1.5 py-0.5 rounded-full ${
                                    d.estado === "PAGADO"
                                      ? "bg-green-900/30 text-green-400"
                                      : "bg-yellow-900/20 text-yellow-500"
                                  }`}
                                >
                                  {d.estado === "PAGADO" ? "✓" : d.estado === "PARCIAL" ? "Parc." : "Pend."}
                                </span>
                              </div>
                            </div>
                          ))}
                          {a.sinCxP.map((s) => (
                            <div key={s.proveedorEventoId} className="flex items-center justify-between gap-2">
                              <p className="text-xs text-gray-500 truncate">{s.proyectoNombre}</p>
                              <div className="flex items-center gap-2 shrink-0">
                                <p className="text-xs text-gray-300">{fmt(s.monto)}</p>
                                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-orange-900/20 text-orange-400">
                                  Sin CxP
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>

                        <DatosBancariosAcreedor
                          datos={a.datosBancarios}
                          nombre={a.nombre}
                          fichaHref={fichaAcreedorHref(a.tipoAcreedor, a.acreedorId)}
                          className="mb-3"
                        />

                        {a.todoPagado ? (
                          <div className="flex items-center justify-center gap-1.5 py-1.5 text-xs text-green-500">
                            <span>✓</span>
                            <span>Pagado</span>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {a.porPagar > 0 && (
                              <button
                                onClick={() => abrirModalPago([a])}
                                className="w-full py-1.5 rounded-lg bg-[#B3985B] hover:bg-[#c9a96a] text-black text-xs font-semibold transition-colors"
                              >
                                Registrar pago · {fmt(a.porPagar)}
                              </button>
                            )}
                            {a.porFormalizar > 0 && (
                              <button
                                onClick={() => formalizar(a)}
                                disabled={formalizando === a.key}
                                className="w-full py-1.5 rounded-lg border border-[#333] hover:border-[#B3985B]/40 text-gray-500 hover:text-[#B3985B] text-xs transition-colors disabled:opacity-40 inline-flex items-center justify-center gap-1.5"
                              >
                                {formalizando === a.key ? (
                                  "Generando..."
                                ) : (
                                  <>
                                    <FileText strokeWidth={1.75} className="w-3.5 h-3.5" /> Generar nota por pagar ·{" "}
                                    {fmt(a.porFormalizar)}
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}

                  <div className="px-5 py-3 bg-[#0d0d0d] border-t border-[#222]">
                    <div className="flex justify-between text-xs text-gray-400 mb-1">
                      <span>Pendiente de pago</span>
                      <span className="text-yellow-400 font-semibold">{fmt(totalPorPagar)}</span>
                    </div>
                    {totalPorFormalizar > 0 && (
                      <div className="flex justify-between text-xs text-gray-600">
                        <span>Sin formalizar</span>
                        <span className="text-orange-400">{fmt(totalPorFormalizar)}</span>
                      </div>
                    )}
                    {totalPagado > 0 && (
                      <div className="flex justify-between text-xs text-gray-600">
                        <span>Ya pagado</span>
                        <span className="text-green-500">{fmt(totalPagado)}</span>
                      </div>
                    )}
                    {totalPorPagar > 0 && (
                      <button
                        onClick={() => abrirModalPago(cartera.filter((a) => a.porPagar > 0))}
                        className="w-full mt-3 py-2 rounded-lg border border-[#B3985B]/40 hover:bg-[#B3985B]/10 text-[#B3985B] text-xs font-medium transition-colors"
                      >
                        Registrar pago a todos · {fmt(totalPorPagar)}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* ── Resumen de eventos (cuando modoOrden === "proveedor") ── */
            <div className="ms-table-wrapper sticky top-6">
              <div className="px-5 py-3 bg-[#1a1a1a] border-b border-[#222]">
                <p className="text-sm font-semibold text-[#B3985B] uppercase tracking-wider">Resumen de eventos</p>
                <p className="text-xs text-gray-600 mt-0.5">
                  {proyectos.length} evento{proyectos.length !== 1 ? "s" : ""}
                  {" · "}
                  {fmtDate(data.desde, { weekday: undefined })} – {fmtDate(data.hasta, { weekday: undefined })}
                </p>
              </div>

              {proyectos.length === 0 ? (
                <p className="text-gray-600 text-sm text-center py-8">Sin eventos en este ciclo</p>
              ) : (
                <div>
                  {proyectos.map((p) => {
                    const total = p.gastos.reduce((s, g) => s + g.monto, 0);
                    const sinFormalizar = p.gastos.filter((g) => g.estado === "SIN_CXP" && g.monto > 0).length;
                    return (
                      <div
                        key={p.id}
                        className="px-5 py-3 border-b border-[#0d0d0d] last:border-0 hover:bg-[#141414] transition-colors"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <Link
                              href={`/proyectos/${p.id}`}
                              className="text-white text-sm font-medium hover:text-[#B3985B] transition-colors truncate block"
                            >
                              {p.nombre}
                            </Link>
                            <p className="text-xs text-gray-500 truncate">
                              {p.cliente} · {fmtDate(p.fechaEvento)}
                              {p.arrastre && <span className="text-red-400"> · ciclo anterior</span>}
                            </p>
                          </div>
                          <p className="text-sm font-bold text-[#B3985B] shrink-0">{fmt(total)}</p>
                        </div>
                        <div className="mt-2 flex items-center justify-between text-[11px] text-gray-500">
                          <span>{p.gastos.length} gasto(s)</span>
                          {sinFormalizar > 0 && (
                            <span className="text-orange-400">{sinFormalizar} sin formalizar</span>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {totalPorPagar > 0 && (
                    <div className="p-4 border-t border-[#222] bg-[#0d0d0d]">
                      <button
                        onClick={() => abrirModalPago(cartera.filter((a) => a.porPagar > 0))}
                        className="w-full py-2 rounded-lg border border-[#B3985B]/40 hover:bg-[#B3985B]/10 text-[#B3985B] text-xs font-medium transition-colors"
                      >
                        Registrar pago a todos · {fmt(totalPorPagar)}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {pagoTarget && (
        <ModalRegistrarPago
          titulo={pagoTarget.length === 1 ? `Pagar a ${pagoTarget[0].nombre}` : "Pagar a proveedores"}
          subtitulo={`Ciclo del ${fmtDate(ciclo, { weekday: undefined, day: "numeric", month: "long" })}`}
          grupos={grupos}
          cuentas={data?.cuentas ?? []}
          guardando={guardando}
          onCerrar={() => {
            if (!guardando) setPagoTarget(null);
          }}
          onConfirmar={confirmarPago}
        />
      )}
    </div>
  );
}
function EditableGastoRow({
  gasto,
  proveedores,
  proyectoId,
  onUpdate,
  onDelete,
  isDeleting,
  showEventoInsteadOfAcreedor,
  proyectoNombre,
  proyectoCliente,
}: {
  gasto: Gasto;
  proveedores: { id: string; nombre: string; empresa: string | null }[];
  proyectoId: string;
  onUpdate: () => void;
  onDelete?: (gasto: Gasto, proyectoId: string) => void;
  isDeleting?: boolean;
  showEventoInsteadOfAcreedor?: boolean;
  proyectoNombre?: string;
  proyectoCliente?: string;
}) {
  const [editingAcreedor, setEditingAcreedor] = useState(false);
  const [editingConcepto, setEditingConcepto] = useState(false);
  const [editingOrigen, setEditingOrigen] = useState(false);
  const [editingMonto, setEditingMonto] = useState(false);
  const [editingNotas, setEditingNotas] = useState(false);

  const [acreedorVal, setAcreedorVal] = useState(gasto.acreedorId || "");
  const [conceptoVal, setConceptoVal] = useState(gasto.concepto || "");
  const [origenVal, setOrigenVal] = useState<"COORDINADO" | "IMPREVISTO" | "DIRECTO">(gasto.origen);
  const [unidadesVal, setUnidadesVal] = useState(gasto.unidades?.toString() || "1");
  const [montoVal, setMontoVal] = useState(gasto.monto?.toString() || "");
  const [notasVal, setNotasVal] = useState(gasto.notas || "");

  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setAcreedorVal(gasto.acreedorId || "");
    setConceptoVal(gasto.concepto || "");
    setOrigenVal(gasto.origen);
    setUnidadesVal(gasto.unidades?.toString() || "1");
    setMontoVal(gasto.monto?.toString() || "");
    setNotasVal(gasto.notas || "");
  }, [gasto.acreedorId, gasto.concepto, gasto.origen, gasto.unidades, gasto.monto, gasto.notas]);

  async function saveAcreedor(provId: string) {
    if (provId === (gasto.acreedorId || "")) { setEditingAcreedor(false); return; }
    setSaving(true);
    try {
      if (gasto.proveedorEventoId) {
        const prov = proveedores.find(p => p.id === provId);
        await fetch(`/api/proyectos/${proyectoId}/proveedores-evento/${gasto.proveedorEventoId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ 
            proveedorId: provId || null,
            nombreProveedor: prov ? (prov.empresa || prov.nombre) : "Sin proveedor"
          }),
        });
      } else if (gasto.cuentaPagarId) {
        await fetch(`/api/cuentas-pagar/${gasto.cuentaPagarId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ proveedorId: provId || null }),
        });
      }
      onUpdate();
    } finally {
      setSaving(false);
      setEditingAcreedor(false);
    }
  }

  async function saveConcepto() {
    const val = conceptoVal.trim();
    if (val === gasto.concepto) { setEditingConcepto(false); return; }
    setSaving(true);
    try {
      if (gasto.proveedorEventoId) {
        await fetch(`/api/proyectos/${proyectoId}/proveedores-evento/${gasto.proveedorEventoId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ servicioEquipo: val }),
        });
      } else if (gasto.cuentaPagarId) {
        await fetch(`/api/cuentas-pagar/${gasto.cuentaPagarId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ concepto: val }),
        });
      }
      onUpdate();
    } finally {
      setSaving(false);
      setEditingConcepto(false);
    }
  }

  async function saveOrigen() {
    setEditingOrigen(false);
    setSaving(true);
    try {
      const u = parseInt(unidadesVal) || 1;
      if (gasto.proveedorEventoId) {
        await fetch(`/api/proyectos/${proyectoId}/proveedores-evento/${gasto.proveedorEventoId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ 
            imprevisto: origenVal === "IMPREVISTO",
            unidades: u,
          }),
        });
      }
      onUpdate();
    } finally {
      setSaving(false);
    }
  }

  async function saveMonto() {
    const num = parseFloat(montoVal);
    if (isNaN(num) || num === gasto.monto) { setEditingMonto(false); return; }
    setSaving(true);
    try {
      if (gasto.proveedorEventoId) {
        await fetch(`/api/proyectos/${proyectoId}/proveedores-evento/${gasto.proveedorEventoId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ costoAcordado: num }),
        });
      } else if (gasto.cuentaPagarId) {
        await fetch(`/api/cuentas-pagar/${gasto.cuentaPagarId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ monto: num, motivo: "Ajuste directo desde tabla de finanzas" }),
        });
      }
      onUpdate();
    } finally {
      setSaving(false);
      setEditingMonto(false);
    }
  }

  async function saveNotas() {
    setEditingNotas(false);
    const trimmed = notasVal.trim();
    if (trimmed === (gasto.notas || "")) return;
    setSaving(true);
    try {
      if (gasto.proveedorEventoId) {
        await fetch(`/api/proyectos/${proyectoId}/proveedores-evento/${gasto.proveedorEventoId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ notas: trimmed || null }),
        });
      } else if (gasto.cuentaPagarId) {
        await fetch(`/api/cuentas-pagar/${gasto.cuentaPagarId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ notas: trimmed || null }),
        });
      }
      onUpdate();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid grid-cols-[1fr_1fr_90px_100px_72px_32px] gap-2 px-4 py-2 border-b border-[#0d0d0d] last:border-0 items-center hover:bg-[#111] transition-colors">
      {/* 1. Proveedor / Acreedor Editable O Evento */}
      {showEventoInsteadOfAcreedor ? (
        <div className="min-w-0">
          <Link
            href={`/proyectos/${proyectoId}`}
            className="text-white hover:text-[#B3985B] text-xs font-semibold truncate block transition-colors"
          >
            {proyectoNombre || "Ver proyecto"}
          </Link>
          {proyectoCliente && (
            <span className="text-[10px] text-gray-500 truncate block">
              {proyectoCliente}
            </span>
          )}
        </div>
      ) : (
        <div 
          className={`min-w-0 -mx-1 px-1 py-0.5 rounded ${gasto.estado !== "PAGADO" ? "cursor-pointer hover:bg-[#222]" : ""}`}
          onClick={() => { if (!editingAcreedor && gasto.estado !== "PAGADO") setEditingAcreedor(true); }}
        >
          {editingAcreedor ? (
            <select
              autoFocus
              value={acreedorVal}
              onChange={(e) => {
                setAcreedorVal(e.target.value);
                saveAcreedor(e.target.value);
              }}
              onBlur={() => setEditingAcreedor(false)}
              disabled={saving}
              className="w-full bg-[#1a1a1a] border border-[#333] text-white text-xs rounded px-1 py-0.5 focus:outline-none focus:border-[#B3985B]"
            >
              <option value="">Sin proveedor</option>
              {proveedores.map(p => (
                <option key={p.id} value={p.id}>{p.empresa || p.nombre}</option>
              ))}
            </select>
          ) : (
            <>
              <p className="text-sm text-white truncate">{gasto.acreedorNombre || "Sin proveedor"}</p>
              <p className="text-[10px] text-gray-600">
                {TIPO_ACREEDOR_LABEL[gasto.tipoAcreedor] ?? gasto.tipoAcreedor}
              </p>
            </>
          )}
        </div>
      )}

      {/* 2. Concepto / Servicio Editable */}
      <div 
        className={`min-w-0 -mx-1 px-1 py-0.5 rounded ${gasto.estado !== "PAGADO" ? "cursor-pointer hover:bg-[#222]" : ""}`}
        onClick={() => { if (!editingConcepto && gasto.estado !== "PAGADO") setEditingConcepto(true); }}
      >
        {editingConcepto ? (
          <input
            autoFocus
            type="text"
            value={conceptoVal}
            onChange={(e) => setConceptoVal(e.target.value)}
            onBlur={saveConcepto}
            onKeyDown={e => e.key === "Enter" && saveConcepto()}
            disabled={saving}
            className="w-full bg-[#1a1a1a] border border-[#333] text-white text-xs rounded px-1 py-0.5 focus:outline-none focus:border-[#B3985B]"
          />
        ) : (
          <>
            <p className="text-xs text-gray-400 truncate">{gasto.concepto}</p>
            {gasto.solicitadoPor && (
              <p className="text-[10px] text-gray-600 truncate">pidió {gasto.solicitadoPor}</p>
            )}
          </>
        )}
      </div>

      {/* 3. Origen / Unidades Editable */}
      <div className="relative -mx-1 px-1 py-0.5 rounded cursor-pointer hover:bg-[#222]">
        {editingOrigen ? (
          <div className="absolute left-0 top-full mt-1 z-50 w-[220px] bg-[#111] border border-[#333] rounded-lg shadow-2xl p-3 flex flex-col gap-2" onClick={e => e.stopPropagation()}>
            <div className="text-[10px] text-gray-400 font-medium uppercase tracking-wider">Origen y Unidades</div>
            <select
              value={origenVal}
              onChange={e => setOrigenVal(e.target.value as "COORDINADO" | "IMPREVISTO" | "DIRECTO")}
              className="w-full bg-[#1a1a1a] border border-[#222] rounded px-2 py-1.5 text-white text-xs focus:outline-none focus:border-[#B3985B]"
            >
              <option value="COORDINADO">Coordinado</option>
              <option value="IMPREVISTO">Imprevisto</option>
              {gasto.origen === "DIRECTO" && <option value="DIRECTO">Directo CxP</option>}
            </select>
            <div>
              <label className="text-[10px] text-gray-500 uppercase tracking-wide block mb-1">Unidades</label>
              <input
                type="number"
                min="1"
                value={unidadesVal}
                onChange={e => setUnidadesVal(e.target.value)}
                className="w-full bg-[#1a1a1a] border border-[#222] rounded px-2 py-1.5 text-white text-xs focus:outline-none focus:border-[#B3985B]"
              />
            </div>
            <button
              onClick={saveOrigen}
              disabled={saving}
              className="w-full mt-1 bg-[#B3985B] hover:bg-[#c9a96a] text-black font-semibold text-xs py-1.5 rounded transition-colors"
            >
              Aplicar cambios
            </button>
          </div>
        ) : (
          <div onClick={() => { if (gasto.estado !== "PAGADO") setEditingOrigen(true); }}>
            <span className={`text-[10px] font-semibold uppercase tracking-wider ${ORIGEN_COLOR[gasto.origen]}`}>
              {ORIGEN_LABEL[gasto.origen] || gasto.origen}
            </span>
            {gasto.unidades != null && gasto.unidades > 1 && (
              <span className="text-[10px] text-gray-500 ml-1">×{gasto.unidades}</span>
            )}
          </div>
        )}
      </div>

      {/* 4. Monto & Notas Editable */}
      <div className="relative flex items-center justify-end gap-1.5 -mx-1 px-1 py-0.5 rounded hover:bg-[#222]">
        {editingNotas ? (
          <div className="absolute right-0 top-full mt-1 z-50 w-[250px] bg-[#111] border border-[#333] rounded-lg shadow-2xl p-2" onClick={e => e.stopPropagation()}>
            <div className="text-[10px] text-gray-400 mb-1.5 font-medium uppercase tracking-wider">Nota interna (Proveedor)</div>
            <textarea
              autoFocus
              value={notasVal}
              onChange={e => setNotasVal(e.target.value)}
              onBlur={saveNotas}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  saveNotas();
                }
              }}
              className="w-full bg-[#1a1a1a] border border-[#222] rounded px-2 py-1.5 text-white text-xs focus:outline-none focus:border-[#B3985B] resize-none h-[60px]"
              placeholder="Escribe comentarios de uso interno..."
            />
          </div>
        ) : editingMonto ? (
          <input
            autoFocus
            type="number"
            min="0"
            step="0.01"
            value={montoVal}
            onChange={(e) => setMontoVal(e.target.value)}
            onBlur={saveMonto}
            onKeyDown={e => e.key === "Enter" && saveMonto()}
            disabled={saving}
            className="w-full bg-[#1a1a1a] border border-[#333] text-white text-sm text-right rounded px-1 py-0.5 focus:outline-none focus:border-[#B3985B]"
            placeholder="0"
          />
        ) : (
          <>
            <button 
              onClick={() => { setEditingNotas(true); }}
              className={`p-1 rounded-md transition-colors ${gasto.notas ? 'text-[#B3985B] bg-[#B3985B]/10 hover:bg-[#B3985B]/20' : 'text-gray-600 hover:text-gray-400'}`}
              title={gasto.notas || "Añadir nota interna"}
            >
              <MessageSquare className="w-3 h-3" />
            </button>
            <div 
              className={`cursor-pointer text-right min-w-[50px] ${gasto.estado !== "PAGADO" ? "" : "pointer-events-none"}`}
              onClick={() => { if (gasto.estado !== "PAGADO") setEditingMonto(true); }}
            >
              <p className={`text-sm font-medium ${gasto.monto > 0 ? "text-white" : "text-gray-600"}`}>
                {gasto.monto > 0 ? fmt(gasto.monto) : "—"}
              </p>
              {gasto.estado === "PARCIAL" && (
                <p className="text-[10px] text-yellow-500">resta {fmt(gasto.saldo)}</p>
              )}
            </div>
          </>
        )}
      </div>

      {/* 5. Estado Pill */}
      <div className="flex justify-end">
        <span
          className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${
            gasto.estado === "PAGADO"
              ? "bg-green-900/40 text-green-400"
              : gasto.estado === "PARCIAL"
                ? "bg-yellow-900/30 text-yellow-400"
                : gasto.estado === "PENDIENTE"
                  ? "bg-yellow-900/20 text-yellow-500"
                  : gasto.monto > 0
                    ? "bg-orange-900/20 text-orange-400"
                    : "text-gray-700"
          }`}
        >
          {gasto.estado === "PAGADO"
            ? "Pagado"
            : gasto.estado === "PARCIAL"
              ? "Parcial"
              : gasto.estado === "PENDIENTE"
                ? "Pend."
                : gasto.monto > 0
                  ? "Sin CxP"
                  : "—"}
        </span>
      </div>

      {/* 6. Tache / Eliminar */}
      <div className="flex justify-center">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onDelete?.(gasto, proyectoId);
          }}
          disabled={isDeleting}
          className="p-1 rounded text-gray-600 hover:text-red-400 hover:bg-red-950/30 transition-colors disabled:opacity-40"
          title="Eliminar gasto de este proyecto"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
