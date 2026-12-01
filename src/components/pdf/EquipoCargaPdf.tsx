import React from "react";
import { View, Text, Image, StyleSheet } from "@react-pdf/renderer";

/**
 * Tarjeta de un equipo en las listas de carga de los PDF (Lista de carga,
 * Ficha operativa, Ficha de técnicos). Es UNA sola pieza para que los
 * documentos se lean igual en bodega: la cantidad va pegada al nombre y dicha
 * en palabras ("Cantidad: 4 unidades"), y los accesorios llevan su propia
 * cantidad junto al nombre, en tinta oscura, sin perder el gris de la hoja.
 */

const INK1 = "#111111";
const INK2 = "#2a2a2a";
const INK5 = "#555555";
const INK7 = "#7a7a7a";
const BORDER = "#e0e0e0";
const BORDER_ACC = "#e4e4e4";
const FONDO_ACC = "#f7f7f7";
const GOLD = "#9A7A3F";
const AMBAR = "#b45309";

export function unidades(n: number): string {
  return `${n} ${n === 1 ? "unidad" : "unidades"}`;
}

const s = StyleSheet.create({
  card: { backgroundColor: "#ffffff", borderWidth: 1, borderColor: BORDER, borderRadius: 5, marginBottom: 7, overflow: "hidden" },
  head: { flexDirection: "row", alignItems: "center", paddingHorizontal: 11, paddingVertical: 8 },
  check: { width: 13, height: 13, borderWidth: 1.5, borderColor: INK1, borderRadius: 2, marginRight: 9, flexShrink: 0 },
  img: { width: 38, height: 38, marginRight: 9, objectFit: "contain", flexShrink: 0 },
  cuerpo: { flex: 1 },
  nombre: { fontSize: 10.5, color: INK1, fontFamily: "Helvetica-Bold" },
  metaRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", marginTop: 3.5 },
  cant: { backgroundColor: "#f0f0f0", borderRadius: 3, paddingHorizontal: 5, paddingVertical: 2, marginRight: 7 },
  cantTxt: { fontSize: 8, color: INK5 },
  cantNum: { fontFamily: "Helvetica-Bold", color: INK1 },
  desc: { fontSize: 8, color: INK7 },
  tag: { borderWidth: 0.6, borderRadius: 3, paddingHorizontal: 5, paddingVertical: 2, marginLeft: 6, flexShrink: 0 },
  tagTxt: { fontSize: 6.5, fontFamily: "Helvetica-Bold", textTransform: "uppercase", letterSpacing: 0.5 },
  // Franjas internas (nota, accesorios, montaje) — cada una separada por una línea fina
  franja: { borderTopWidth: 1, borderTopColor: BORDER },
  notaTxt: { fontSize: 8, color: INK5, fontStyle: "italic", paddingHorizontal: 11, paddingVertical: 5 },
  montajeTxt: { fontSize: 7.5, color: GOLD, paddingHorizontal: 11, paddingVertical: 5 },
  // Accesorios
  accWrap: { backgroundColor: FONDO_ACC, paddingHorizontal: 9, paddingTop: 6, paddingBottom: 4 },
  accLabel: { fontSize: 6.5, color: INK7, fontFamily: "Helvetica-Bold", textTransform: "uppercase", letterSpacing: 1.2, marginBottom: 5, marginLeft: 2 },
  accGrid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" },
  accItem: {
    flexDirection: "row", alignItems: "flex-start", width: "49.2%", marginBottom: 4,
    backgroundColor: "#ffffff", borderWidth: 0.75, borderColor: BORDER_ACC, borderRadius: 3,
    paddingHorizontal: 7, paddingVertical: 5,
  },
  accCheck: { width: 10, height: 10, borderWidth: 1.2, borderColor: INK1, borderRadius: 1.5, marginRight: 7, marginTop: 0.5, flexShrink: 0 },
  accTxt: { flex: 1, fontSize: 8.5, color: INK2 },
  accDetalle: { color: INK7 },
  accCant: { fontSize: 7.5, color: INK7 },
  accCantNum: { fontFamily: "Helvetica-Bold", color: INK1 },
});

export type AccesorioCarga = { nombre: string; cantidad: number; detalle?: string | null };

export function EquipoCargaCard({
  nombre, descripcion, cantidad, imagenUrl, etiqueta, nota, montaje, accesorios = [],
}: {
  nombre: string;
  /** Texto secundario (tipo de equipo); se omite si repite el nombre. */
  descripcion?: string | null;
  cantidad: number;
  imagenUrl?: string | null;
  /** Marca a la derecha: "Externo", "Tercero", "Adicional"… */
  etiqueta?: { texto: string; tono: "ambar" | "gris" } | null;
  nota?: string | null;
  montaje?: string | null;
  accesorios?: AccesorioCarga[];
}) {
  const desc = descripcion && descripcion.trim() && descripcion.trim() !== nombre.trim() ? descripcion.trim() : null;
  const accs = accesorios.filter((a) => a.nombre);
  const notaTxt = (nota ?? "").trim();
  const tagColor = etiqueta?.tono === "ambar" ? AMBAR : INK7;

  return (
    <View style={s.card} wrap={false}>
      <View style={s.head}>
        <View style={s.check} />
        {imagenUrl ? <Image src={imagenUrl} style={s.img} /> : null}
        <View style={s.cuerpo}>
          <Text style={s.nombre}>{nombre}</Text>
          <View style={s.metaRow}>
            <View style={s.cant}>
              <Text style={s.cantTxt}>
                Cantidad: <Text style={s.cantNum}>{unidades(cantidad)}</Text>
              </Text>
            </View>
            {desc ? <Text style={s.desc}>{desc}</Text> : null}
          </View>
        </View>
        {etiqueta ? (
          <View style={[s.tag, { borderColor: tagColor, backgroundColor: etiqueta.tono === "ambar" ? "#b4530914" : "#f5f5f5" }]}>
            <Text style={[s.tagTxt, { color: tagColor }]}>{etiqueta.texto}</Text>
          </View>
        ) : null}
      </View>

      {notaTxt ? (
        <View style={s.franja}>
          <Text style={s.notaTxt}>Nota: {notaTxt}</Text>
        </View>
      ) : null}

      {accs.length > 0 && (
        <View style={[s.franja, s.accWrap]}>
          <Text style={s.accLabel}>Accesorios</Text>
          <View style={s.accGrid}>
            {accs.map((a, j) => (
              <View key={j} style={s.accItem}>
                <View style={s.accCheck} />
                <Text style={s.accTxt}>
                  {a.nombre}
                  {a.detalle ? <Text style={s.accDetalle}> ({a.detalle})</Text> : null}
                  <Text style={s.accCant}>
                    {"   "}Cantidad: <Text style={s.accCantNum}>{unidades(a.cantidad)}</Text>
                  </Text>
                </Text>
              </View>
            ))}
          </View>
        </View>
      )}

      {montaje ? (
        <View style={s.franja}>
          <Text style={s.montajeTxt}>{montaje}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** Encabezado negro de categoría, pegado a la primera tarjeta. */
export function CategoriaCargaHead({ nombre }: { nombre: string }) {
  return (
    <View style={{ backgroundColor: INK1, paddingHorizontal: 11, paddingVertical: 4.5, marginBottom: 4 }} wrap={false} minPresenceAhead={60}>
      <Text style={{ fontSize: 7, color: "#ffffff", textTransform: "uppercase", letterSpacing: 1.5, fontFamily: "Helvetica-Bold" }}>
        {nombre}
      </Text>
    </View>
  );
}
