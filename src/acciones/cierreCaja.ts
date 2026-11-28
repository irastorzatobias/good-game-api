// Cierre de caja, como queda en sal_caja (deducido de los cierres de 2026: el código del cierre no se pudo leer).
//
// sal_caja tiene una fila por caja (un día, o varios si no se cerró): SC_FECHA_D desde, SC_FECHA_H hasta (vacía
// mientras está abierta, con SC_CERRADA "1"; al cerrar, "0"), SC_NUM_CAJ correlativo. Los importes son acumulados
// históricos: los de la caja anterior más los movimientos de caja de estos días, por columna de caja:
//   CAJ_IMPORT → SC_ENTRADA / SC_SALIDA_ (efectivo)   CAJ_TARJET → SC_ENTTAR / SC_SALTAR
//   CAJ_DOLAR_ → SC_ENTDOL / SC_SALDOL (caja mayor)   CAJ_CHEQUE → SC_ENTCHQ / SC_OUTCHQ
// según CAJ_INGEGR. SC_SALCHQ no es un acumulado: es lo que suman los cheques de terceros en cartera al cerrar.
// La caja siguiente la abre sistema.exe el primer día que se usa (SC_FECHA_D es ese día, salteando feriados): el
// cierre no la crea.

import type { Plan } from '../escritor/plan.ts'
import { r2 } from './valores.ts'

export type TotalesCaja = {
  SC_ENTRADA: number; SC_SALIDA_: number; SC_ENTTAR: number; SC_SALTAR: number; SC_ENTDOL: number; SC_SALDOL: number
  SC_ENTCHQ: number; SC_OUTCHQ: number; SC_SALCHQ: number
}
export type MovimientoCaja = { ingegr: string; importe: number; tarjeta: number; dolar: number; cheque: number }

/** Los acumulados al cierre: los de la caja anterior más los movimientos de esta; `enCartera`, los cheques en cartera. */
export function totalesAlCierre(anterior: TotalesCaja, movimientos: MovimientoCaja[], enCartera: number): TotalesCaja {
  const t = { ...anterior, SC_SALCHQ: enCartera }
  for (const m of movimientos) {
    if (m.ingegr === 'I') {
      t.SC_ENTRADA += m.importe; t.SC_ENTTAR += m.tarjeta; t.SC_ENTDOL += m.dolar; t.SC_ENTCHQ += m.cheque
    } else if (m.ingegr === 'E') {
      t.SC_SALIDA_ += m.importe; t.SC_SALTAR += m.tarjeta; t.SC_SALDOL += m.dolar; t.SC_OUTCHQ += m.cheque
    }
  }
  return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, r2(v)])) as TotalesCaja
}

/** Lo que hay en caja según los acumulados. */
export const saldos = (t: TotalesCaja) => ({
  efectivo: r2(t.SC_ENTRADA - t.SC_SALIDA_), tarjetas: r2(t.SC_ENTTAR - t.SC_SALTAR), mayor: r2(t.SC_ENTDOL - t.SC_SALDOL), cheques: t.SC_SALCHQ,
})

export type EntradaCierre = {
  /** Hasta qué día se cierra. */
  fecha: string
  totales: TotalesCaja
  /** La caja abierta (la fila de sal_caja con SC_CERRADA "1"); `nueva` si no hay (se agrega la fila ya cerrada). */
  abierta: { desde: string; numero: number; nueva?: boolean }
}

export function planCierreCaja(e: EntradaCierre): Plan {
  if (e.fecha < e.abierta.desde) throw new Error('La caja no puede cerrar antes del día en que se abrió')
  const cierre = { SC_CERRADA: '0', SC_FECHA_H: { fecha: e.fecha }, ...e.totales }
  if (e.abierta.nueva) {
    return {
      accion: 'cierre de caja',
      pasos: [{ tipo: 'alta', tabla: 'sal_caja', fila: { ...cierre, SC_FECHA_D: { fecha: e.abierta.desde }, SC_NUM_CAJ: e.abierta.numero, SC_HOJANRO: 0 } }],
    }
  }
  return {
    accion: 'cierre de caja',
    pasos: [{ tipo: 'cambio', tabla: 'sal_caja', donde: { SC_CERRADA: '1', SC_NUM_CAJ: e.abierta.numero }, campos: cierre }],
  }
}
