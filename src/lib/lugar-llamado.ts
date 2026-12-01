// El llamado es en la bodega salvo que el proyecto diga otro lugar.
// En BD `lugarLlamado` vacío = bodega; solo se guarda texto cuando es otro sitio.
export const LUGAR_LLAMADO_BODEGA = "Bodega Mainstage";

export function lugarLlamadoDe(valor: string | null | undefined): string {
  return valor?.trim() || LUGAR_LLAMADO_BODEGA;
}
