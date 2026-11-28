// Cómo escribe sistema.exe los valores que comparten los comprobantes con formas de pago (recibos de clientes y órdenes
// de pago a proveedores): importes, recortes de texto, el visor de for_pago y el número de recibo.

import type { Formato } from '../escritor/plan.ts'

/** Redondeo a centavos sin el error binario de los .xx5 (0.285 * 100 = 28.499999...). */
export const r2 = (n: number) => Math.round(Number(n.toFixed(10)) * 100) / 100

/**
 * sistema.exe copia nombres y cuentas a campos más cortos (cheques.CH_NOMBR C20, caja.CAJ_COMENT C30...) y FoxPro los
 * recorta: se escribe lo mismo.
 */
export const recorte = (s: string, n: number) => s.slice(0, n)

/** Str(n, 10, 2) de FoxPro. */
const str10 = (n: number) => n.toFixed(2).padStart(10)
/** La fecha del visor: DtoC (dd/mm/aa, vacía "  /  /  ") en 10 columnas, alineada a la derecha. */
const dtoc = (f?: string) => (f ? `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(2, 4)}` : '  /  /  ').padStart(10)

/**
 * FP_VIEWER a columnas fijas: tipo (1), banco o tarjeta (3-17), plaza (19-33), número (35-49), fecha (51-60) e importe
 * (62-71). El sistema lo vuelve a leer por posición (SubStr(FP_VIEWER, 35, 15)...). Un número más largo pisa el
 * separador que le sigue, como en los recibos reales ("0001-2026-008406").
 */
export function visor(tipo: string, a: string, b: string, c: string, fecha: string | undefined, importe: number) {
  const v = [...' '.repeat(71)]
  // Los espacios no pisan: así un número largo se ve entero aunque invada el relleno de la fecha.
  const poner = (desde: number, texto: string) => [...texto].forEach((ch, i) => ch !== ' ' && (v[desde + i] = ch))
  poner(0, tipo)
  poner(2, a.slice(0, 15))
  poner(18, b.slice(0, 15))
  poner(34, c.slice(0, 18)) // hasta donde empieza la fecha (dd/mm/aa en 53-60)
  poner(50, dtoc(fecha))
  poner(61, str10(importe))
  return v.join('')
}

/**
 * Los códigos de dos caracteres (banco de un cheque propio, cuotas de un cupón, tarjeta) van alineados a la derecha
 * (" 1"), como Str(n, 2). El lector de DBF recorta, así que el banco de pruebas no ve la alineación: va acá.
 */
export const codigo2 = (c: string | number) => String(c).trim().padStart(2)

/** Número de recibo (de cliente o de orden de pago) en docum: " " + StrZero(n, 12). */
export const NRO_RECIBO: Formato = { base: 10, largo: 12, relleno: '0', prefijo: ' ' }

/** Primer y último día del mes de una fecha AAAA-MM-DD. */
export function mes(fecha: string) {
  const [a, m] = fecha.split('-').map(Number)
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate()
  return { desde: `${fecha.slice(0, 7)}-01`, hasta: `${fecha.slice(0, 7)}-${String(ultimo).padStart(2, '0')}` }
}

/** Clave de cheques, cupones y cheques propios: la letra de la terminal + Str(RecNo(), 7) del registro nuevo. */
export const porRegistro = (machin: string) => (registro: string) =>
  ({ registro, formato: { base: 10, largo: 7, relleno: ' ', prefijo: machin.slice(-1) } as Formato })
