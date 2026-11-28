// Saldo anterior (AN): ajuste del saldo de la cuenta corriente de un cliente o un proveedor, como lo graba sistema.exe
// (deducido de los 1.519 AN de docum; el código no se pudo leer). Se usa para redondeos y diferencias ("CONCILIACION"),
// devoluciones del banco, saldos iniciales.
//
//   - Un solo registro en docum, sin renglones, caja ni formas de pago, y sin terminal ni usuario.
//   - DOC_TOTAL_ con signo: positivo suma a lo que debe la cuenta (tipodocu AN va al Debe), negativo resta.
//   - DOC_NRODOC: "X" + fecha y hora de la carga (AAAAMMDDhhmm); DOC_FECEMI, la fecha del ajuste.
//   - DOC_CLAVE_: sucursal + "@" + el número de registro nuevo (no usa codemstr).
//   - Lo cancelan después los recibos y las órdenes de pago, como a cualquier comprobante.

import type { Plan } from '../escritor/plan.ts'
import { r2, recorte } from './valores.ts'

export type EntradaSaldoAnterior = {
  clipro: 'C' | 'P'
  /** DOC_CUENTA: CLI_CODIGO del cliente o la cuenta del proveedor. */
  cuenta: string
  fecha: string
  /** AAAA-MM-DDTHH:mm de la carga. */
  ahora: string
  importe: number
  observacion: string
  sucursal: string
}

export function planSaldoAnterior(e: EntradaSaldoAnterior): Plan {
  const importe = r2(e.importe)
  if (!importe) throw new Error('El ajuste tiene que tener un importe distinto de cero')
  if (!e.observacion.trim()) throw new Error('Falta el motivo del ajuste')
  return {
    accion: `saldo anterior ${e.clipro} ${e.cuenta.trim()}`,
    pasos: [{
      tipo: 'alta', tabla: 'docum',
      fila: {
        DOC_CLIPRO: e.clipro, DOC_CUENTA: e.cuenta, DOC_FECEMI: { fecha: e.fecha }, DOC_TIPDOC: 'AN', DOC_NRODOC: 'X' + e.ahora.replace(/\D/g, '').slice(0, 12),
        DOC_TOTAL_: importe, DOC_CLAVE_: { registro: 'clave', formato: { base: 10, largo: 6, relleno: ' ', prefijo: `${e.sucursal}@` } },
        DOC_OBSERV: recorte(e.observacion.trim().toUpperCase(), 25), DOC_SUCURS: e.sucursal,
      },
    }],
  }
}
