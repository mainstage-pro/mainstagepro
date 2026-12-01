import React from 'react'
import {
  Document, Page, View, Text, Image, Link, StyleSheet,
} from '@react-pdf/renderer'
import { fmt24to12 } from '@/lib/hora'
import { agruparEquiposDisciplinaCategoria } from '@/lib/orden-equipos'
import { BandaDisciplina } from '@/components/pdf/BandaDisciplina'
import { EquipoCargaCard, CategoriaCargaHead } from '@/components/pdf/EquipoCargaPdf'

// ── Types ──────────────────────────────────────────────────────────────────────

type RiderAccesorioData = {
  id: string
  nombre: string
  cantidad: number
  categoria: string | null
  completado: boolean
}

type ProyectoEquipoData = {
  id: string
  tipo: string  // 'PROPIO' | 'EXTERNO'
  cantidad: number
  notas: string | null
  montaje?: string
  equipo: {
    descripcion: string
    marca: string | null
    modelo: string | null
    imagenUrl: string | null
    categoria: { nombre: string; orden?: number | null; disciplina?: string | null } | null
  }
  riderAccesorios: RiderAccesorioData[]
}

type EquipoRiderExtra = {
  id: string
  descripcion: string
  cantidad: number
  notas: string
  completado: boolean
  accesorios?: { id: string; nombre: string; cantidad: number }[]
  montaje?: string
  proveedor?: string
}

export type RiderPDFData = {
  numeroProyecto: string
  nombre: string
  fechaEvento: string | null
  fechaMontaje: string | null
  lugarEvento: string | null
  horaInicio: string | null
  horaFin: string | null
  horaMontaje: string | null
  horaDesmontaje: string | null
  encargadoCliente: string | null
  encargadoClienteContacto: string | null
  encargadoLugar: string | null
  encargadoLugarContacto: string | null
  cliente: { nombre: string; empresa: string | null; telefono: string | null } | null
  equipos: ProyectoEquipoData[]
  equiposRiderExtra: EquipoRiderExtra[]
  cotizacionLineas: { id: string; tipo: string; descripcion: string; marca: string | null; cantidad: number; notas: string | null }[]
  logoSrc: string | null
  direccionVenue: string | null
  linkMaps: string | null
  indicacionesAcceso: string | null
  horaSalidaBodega: string | null
  puntoSalidaBodega: string | null
  choferNombre: string | null
  contactosEmergencia: string | null
  esRenta?: boolean
  modalidadEntrega?: string | null
  /** El servicio contratado, para que bodega no prepare una salida con el criterio de otro. */
  selloServicio?: string | null
}

// ── Styles ────────────────────────────────────────────────────────────────────

const GOLD   = '#9A7A3F'  // gold oscurecido para legibilidad en blanco
const WHITE  = '#ffffff'  // fondo de página
const LIGHT1 = '#f8f8f8'  // fondo de tarjetas
const BORDER = '#e0e0e0'  // bordes
const INK1   = '#111111'  // texto principal
const INK5   = '#555555'  // texto secundario
const INK8   = '#888888'  // texto tenue

const s = StyleSheet.create({
  page: { backgroundColor: WHITE, padding: 32, fontFamily: 'Helvetica' },
  // Header
  header:     { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20, borderBottomWidth: 1.5, borderBottomColor: INK1, paddingBottom: 16 },
  logo:       { width: 90, height: 24, objectFit: 'contain' },
  headerRight:{ alignItems: 'flex-end' },
  headerTitle:{ fontSize: 9, color: GOLD, letterSpacing: 3, textTransform: 'uppercase', fontFamily: 'Helvetica-Bold' },
  headerSello:{ fontSize: 7.5, color: INK5, letterSpacing: 1.2, textTransform: 'uppercase', fontFamily: 'Helvetica-Bold', marginTop: 3 },
  headerSub:  { fontSize: 14, color: INK1, fontFamily: 'Helvetica-Bold', marginTop: 2 },
  headerDate: { fontSize: 8, color: INK5, marginTop: 3 },
  // Panel de datos del evento — una sola caja con columnas alineadas
  infoPanel:  { borderWidth: 1, borderColor: BORDER, borderRadius: 4, marginBottom: 12, overflow: 'hidden' },
  infoRow:    { flexDirection: 'row', borderBottomWidth: 0.5, borderBottomColor: BORDER, alignItems: 'stretch' },
  infoCell:   { paddingHorizontal: 9, paddingVertical: 7 },
  infoCellDiv:{ borderRightWidth: 0.5, borderRightColor: BORDER },
  infoLabel:  { fontSize: 6.5, color: INK8, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 2.5, fontFamily: 'Helvetica-Bold' },
  infoValue:  { fontSize: 9, color: INK1 },
  infoSub:    { fontSize: 7.5, color: INK5, marginTop: 2 },
  infoLink:   { fontSize: 7.5, color: GOLD, marginTop: 2, textDecoration: 'none' },
  resumenNum: { fontSize: 13, color: INK1, fontFamily: 'Helvetica-Bold' },
  // Section
  sectionHead:{ flexDirection: 'row', alignItems: 'center', marginTop: 16, marginBottom: 8 },
  sectionLine:{ flex: 1, height: 1, backgroundColor: BORDER },
  sectionTxt: { fontSize: 8, color: GOLD, textTransform: 'uppercase', letterSpacing: 2, marginHorizontal: 10, fontFamily: 'Helvetica-Bold' },
  // Las tarjetas de equipo viven en pdf/EquipoCargaPdf (compartidas con las fichas).
  // Footer
  footer:     { marginTop: 32, borderTopWidth: 1, borderTopColor: BORDER, paddingTop: 20 },
  sigRow:     { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  sigBlock:   { width: '45%' },
  sigLine:    { borderBottomWidth: 1, borderBottomColor: INK5, marginBottom: 5 },
  sigLabel:   { fontSize: 8, color: INK5 },
  footerInfo: { fontSize: 7, color: INK8, textAlign: 'center', marginTop: 14 },
})

// ── Helpers ───────────────────────────────────────────────────────────────────

function fmtFecha(iso: string | null): string {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleDateString('es-MX', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    })
  } catch { return iso }
}

function fmtFechaCorta(iso: string | null): string {
  if (!iso) return ''
  try {
    return new Date(iso).toLocaleDateString('es-MX', {
      timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short',
    })
  } catch { return iso }
}

/** Una celda del panel de datos. `peso` reparte el ancho de la fila. */
type InfoCelda = { label: string; value: string; sub?: string; link?: string; peso?: number }

function InfoRow({ celdas }: { celdas: InfoCelda[] }) {
  const total = celdas.reduce((a, c) => a + (c.peso ?? 1), 0)
  return (
    <View style={s.infoRow} wrap={false}>
      {celdas.map((c, i) => (
        <View
          key={c.label}
          style={[
            s.infoCell,
            { width: `${((c.peso ?? 1) / total) * 100}%` },
            i < celdas.length - 1 ? s.infoCellDiv : {},
          ]}
        >
          <Text style={s.infoLabel}>{c.label}</Text>
          <Text style={s.infoValue}>{c.value || '—'}</Text>
          {c.sub
            ? c.link
              ? <Link src={c.link} style={s.infoLink}>{c.sub}</Link>
              : <Text style={s.infoSub}>{c.sub}</Text>
            : null}
        </View>
      ))}
    </View>
  )
}

function SectionHeader({ title }: { title: string }) {
  return (
    <View style={s.sectionHead}>
      <View style={s.sectionLine} />
      <Text style={s.sectionTxt}>{title}</Text>
      <View style={s.sectionLine} />
    </View>
  )
}

// ── Main PDF Component ────────────────────────────────────────────────────────

export function RiderPDF({ data }: { data: RiderPDFData }) {
  // Disciplina → categoría (orden del inventario) → equipo
  const categorias = agruparEquiposDisciplinaCategoria(data.equipos, eq => ({
    categoria: eq.equipo.categoria?.nombre,
    orden: eq.equipo.categoria?.orden,
    disciplina: eq.equipo.categoria?.disciplina,
    descripcion: [eq.equipo.marca, eq.equipo.modelo].filter(Boolean).join(' ') || eq.equipo.descripcion,
  }))

  const totalEquipos = data.equipos.reduce((s, e) => s + e.cantidad, 0)
  const totalAccesorios = data.equipos.reduce((s, e) => s + e.riderAccesorios.length, 0)

  const filasInfo: InfoCelda[][] = [[
    { label: 'Cliente', value: data.cliente?.empresa ?? data.cliente?.nombre ?? '—' },
    { label: 'Venue', value: data.lugarEvento ?? '—' },
    { label: 'Montaje', value: fmt24to12(data.horaMontaje) || '—', sub: fmtFechaCorta(data.fechaMontaje) || fmtFechaCorta(data.fechaEvento) || undefined },
    { label: 'Inicio evento', value: fmt24to12(data.horaInicio) || '—', sub: fmtFechaCorta(data.fechaEvento) || undefined },
  ]]

  const filaLogistica: InfoCelda[] = []
  if (data.direccionVenue || data.linkMaps) {
    filaLogistica.push({
      label: 'Dirección',
      value: data.direccionVenue ?? '—',
      sub: data.linkMaps?.replace(/^https?:\/\//, '') || undefined,
      link: data.linkMaps ?? undefined,
      peso: 2,
    })
  }
  if (data.horaSalidaBodega) {
    filaLogistica.push({
      label: data.puntoSalidaBodega ? `Salida de ${data.puntoSalidaBodega}` : 'Salida de bodega',
      value: fmt24to12(data.horaSalidaBodega) || '—',
    })
  }
  if (data.choferNombre) filaLogistica.push({ label: 'Chofer', value: data.choferNombre })
  if (filaLogistica.length) filasInfo.push(filaLogistica)

  const filaEncargados: InfoCelda[] = []
  if (data.encargadoCliente) {
    filaEncargados.push({
      label: 'Encargado cliente',
      value: `${data.encargadoCliente}${data.encargadoClienteContacto ? ` · ${data.encargadoClienteContacto}` : ''}`,
    })
  }
  if (data.encargadoLugar) {
    filaEncargados.push({
      label: 'Encargado del lugar',
      value: `${data.encargadoLugar}${data.encargadoLugarContacto ? ` · ${data.encargadoLugarContacto}` : ''}`,
    })
  }
  if (filaEncargados.length) filasInfo.push(filaEncargados)

  const resumen = [
    { label: 'Equipos', value: String(data.equipos.length) },
    { label: 'Piezas totales', value: String(totalEquipos) },
    { label: 'Accesorios', value: String(totalAccesorios) },
  ]

  return (
    <Document
      title={`Lista de Carga — ${data.nombre}`}
      author="Mainstage Pro"
      creator="Mainstage Pro"
    >
      <Page size="A4" style={s.page}>
        {/* ── Header ── */}
        <View style={s.header} fixed>
          {data.logoSrc
            ? <Image src={data.logoSrc} style={s.logo} />
            : <Text style={{ fontSize: 14, color: INK1, fontFamily: 'Helvetica-Bold' }}>MAINSTAGE</Text>
          }
          <View style={s.headerRight}>
            <Text style={s.headerTitle}>Lista de Carga</Text>
            {data.selloServicio && (
              <Text style={s.headerSello}>{data.selloServicio}</Text>
            )}
            <Text style={s.headerSub}>{data.nombre}</Text>
            {data.fechaEvento && (
              <Text style={s.headerDate}>{fmtFecha(data.fechaEvento)}</Text>
            )}
          </View>
        </View>

        {/* ── Nota de aplicabilidad (solo renta) ── */}
        {data.esRenta && (
          <View style={{ backgroundColor: LIGHT1, borderWidth: 1, borderColor: GOLD, borderRadius: 4, padding: 10, marginBottom: 12 }}>
            <Text style={{ fontSize: 7, color: GOLD, textTransform: 'uppercase', letterSpacing: 1.5, fontFamily: 'Helvetica-Bold', marginBottom: 4 }}>Aplicabilidad de la lista de carga</Text>
            <Text style={{ fontSize: 9, color: INK1, lineHeight: 1.5 }}>
              {data.modalidadEntrega === 'ENTREGA_VENUE'
                ? 'Prepara este equipo en bodega. Mainstage lo entrega directamente en el venue del evento.'
                : data.modalidadEntrega === 'ENTREGA_BODEGA'
                  ? 'Prepara este equipo en bodega. Mainstage lo entrega en la bodega del cliente.'
                  : 'Prepara este equipo en bodega. Falta definir la modalidad de entrega: confirma si nosotros lo llevamos o si el cliente lo recoge.'}
            </Text>
          </View>
        )}

        {/* ── Datos del evento: un solo panel con las columnas alineadas ── */}
        <View style={s.infoPanel}>
          {filasInfo.map((fila, i) => <InfoRow key={i} celdas={fila} />)}
          <View style={[s.infoRow, { borderBottomWidth: 0, backgroundColor: LIGHT1 }]} wrap={false}>
            {resumen.map((r, i) => (
              <View key={r.label} style={[s.infoCell, { width: '33.3333%' }, i < resumen.length - 1 ? s.infoCellDiv : {}]}>
                <Text style={s.infoLabel}>{r.label}</Text>
                <Text style={s.resumenNum}>{r.value}</Text>
              </View>
            ))}
          </View>
        </View>

        {/* ── Indicaciones de acceso ── */}
        {data.indicacionesAcceso && (
          <View style={{ backgroundColor: LIGHT1, borderWidth: 1, borderColor: BORDER, borderRadius: 4, padding: 10, marginBottom: 12 }}>
            <Text style={{ fontSize: 7, color: INK5, textTransform: 'uppercase', letterSpacing: 1.5, fontFamily: 'Helvetica-Bold', marginBottom: 4 }}>Acceso al venue</Text>
            <Text style={{ fontSize: 9, color: INK1, lineHeight: 1.5 }}>{data.indicacionesAcceso}</Text>
          </View>
        )}

        {/* ── Contactos de emergencia ── */}
        {data.contactosEmergencia && (
          <View style={{ backgroundColor: '#fff8f0', borderWidth: 1, borderColor: '#f59e0b40', borderRadius: 4, padding: 10, marginBottom: 12 }}>
            <Text style={{ fontSize: 7, color: '#92400e', textTransform: 'uppercase', letterSpacing: 1.5, fontFamily: 'Helvetica-Bold', marginBottom: 4 }}>Contactos de emergencia</Text>
            <Text style={{ fontSize: 9, color: INK1, lineHeight: 1.5 }}>{data.contactosEmergencia}</Text>
          </View>
        )}

        {/* ── Equipos por categoría ── */}
        <SectionHeader title="Equipos" />

        {categorias.map(({ categoria: catNombre, items: equipos, disciplina, abreDisciplina }, gi) => (
          <View key={catNombre} style={{ marginBottom: 10 }}>
            {abreDisciplina && <BandaDisciplina disciplina={disciplina} primera={gi === 0} />}
            <CategoriaCargaHead nombre={catNombre} />

            {equipos.map(eq => (
              <EquipoCargaCard
                key={eq.id}
                nombre={[eq.equipo.marca, eq.equipo.modelo].filter(Boolean).join(' ') || eq.equipo.descripcion}
                descripcion={eq.equipo.descripcion}
                cantidad={eq.cantidad}
                imagenUrl={eq.equipo.imagenUrl}
                etiqueta={eq.tipo === 'EXTERNO' ? { texto: 'Externo', tono: 'ambar' } : null}
                nota={eq.notas}
                montaje={eq.montaje}
                accesorios={eq.riderAccesorios}
              />
            ))}
          </View>
        ))}

        {/* ── Equipos adicionales (de cotización — sin inventario propio) ── */}
        {data.cotizacionLineas.length > 0 && (
          <>
            <SectionHeader title="Equipos adicionales" />
            {data.cotizacionLineas.map(l => (
              <EquipoCargaCard
                key={l.id}
                nombre={`${l.descripcion}${l.marca ? ` — ${l.marca}` : ''}`}
                cantidad={l.cantidad}
                etiqueta={l.tipo === 'EQUIPO_EXTERNO' ? { texto: 'Tercero', tono: 'ambar' } : { texto: 'Adicional', tono: 'gris' }}
                nota={l.notas}
              />
            ))}
          </>
        )}

        {/* ── Equipos adicionales (rider extra) ── */}
        {data.equiposRiderExtra.length > 0 && (
          <>
            <SectionHeader title="Equipos adicionales" />
            {data.equiposRiderExtra.map(eq => (
              <EquipoCargaCard
                key={eq.id}
                nombre={eq.descripcion}
                cantidad={eq.cantidad}
                etiqueta={eq.proveedor ? { texto: 'Renta', tono: 'ambar' } : null}
                nota={eq.notas}
                montaje={[eq.proveedor ? `Renta · ${eq.proveedor}` : null, eq.montaje].filter(Boolean).join('  ·  ') || null}
                accesorios={eq.accesorios ?? []}
              />
            ))}
          </>
        )}

        {/* ── Footer ── */}
        <View style={s.footer}>
          <View style={s.sigRow}>
            <View style={s.sigBlock}>
              <View style={s.sigLine} />
              <Text style={s.sigLabel}>Responsable de producción</Text>
            </View>
            <View style={s.sigBlock}>
              <View style={s.sigLine} />
              <Text style={s.sigLabel}>Encargado de carga</Text>
            </View>
          </View>
          <Text style={s.footerInfo}>
            {data.nombre} · Proyecto {data.numeroProyecto} · Mainstage Pro
          </Text>
        </View>

        {/* Page number */}
        <Text
          fixed
          style={{ position: 'absolute', bottom: 16, right: 32, fontSize: 7, color: INK8 }}
          render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`}
        />
      </Page>
    </Document>
  )
}
