// Ajuste de stock tal como lo graba el formulario de ajustes de sistema.exe (código descifrado: AJUSTES_DE_STOCK).
//
// Al agregar: número = el último por el índice NUMERO + 1 (Str(n, 8)), sucursal y fecha del día; el usuario completa
// artículo, cantidad (con signo) y concepto. Al guardar suma la cantidad al stock del artículo:
//   Seek AR_SUCU + AR_CODI → Replace AR_CANT With AR_CANT + cantidad
// No usa contadores de numeros ni toca comprobantes.

import type { Plan } from '../escritor/plan.ts'

export type EntradaAjuste = {
  /** Código compuesto del artículo como en doccuer/ajustock ("1   413"): sucursal (1) + código (6). */
  articulo: string
  /** Unidades a sumar (negativo para restar). */
  cantidad: number
  concepto: string
  fecha: string // AAAA-MM-DD
  sucursal: string
}

export function planAjusteStock(e: EntradaAjuste): Plan {
  if (!Number.isInteger(e.cantidad) || e.cantidad === 0) throw new Error('La cantidad del ajuste tiene que ser un entero distinto de cero')
  if (e.articulo.length !== 7) throw new Error(`Código de artículo inválido: ${JSON.stringify(e.articulo)}`)
  return {
    accion: 'ajuste de stock',
    pasos: [
      { tipo: 'siguiente', nombre: 'numero', tabla: 'ajustock', campo: 'AS_NUMERO_', tag: 'NUMERO' },
      {
        tipo: 'alta',
        tabla: 'ajustock',
        fila: {
          AS_NUMERO_: { contador: 'numero', formato: { base: 10, largo: 8, relleno: ' ', prefijo: '' } },
          AS_FECHA__: { fecha: e.fecha },
          AS_SUCURSA: e.sucursal,
          AS_ARTICUL: e.articulo,
          AS_CANTID_: e.cantidad,
          AS_CONCEP_: e.concepto,
        },
      },
      { tipo: 'cambio', tabla: 'articulo', donde: { AR_SUCU: e.articulo.slice(0, 1), AR_CODI: e.articulo.slice(1) }, campos: { AR_CANT: { suma: e.cantidad } } },
    ],
  }
}
