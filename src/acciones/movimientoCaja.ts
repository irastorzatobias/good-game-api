// Movimiento manual de caja (retiro a caja general, gastos varios, anticipo de sueldo, ingreso de caja general...),
// como lo graba la pantalla de ingresos y egresos de sistema.exe. Deducido de los movimientos de 2026.
//
// No lleva número del día ni clave de comprobante (esos son de los movimientos que genera una venta o un cobro).
// CAJ_IMPORT es la caja del día y CAJ_DOLAR_ la caja mayor (el retiro a caja general sale de una y entra a la otra);
// CAJ_CODGTO, el código de gasto (gastos.DBF). Ingreso o egreso sale del concepto (COD_CAJA.COD_INGEGR).

import type { Plan } from '../escritor/plan.ts'

export type EntradaMovimiento = {
  fecha: string
  /** COD_CAJA.COD_NUMERO y su COD_INGEGR ('I' o 'E'). */
  concepto: { numero: number; ingegr: 'I' | 'E' }
  /** Importe en la caja del día. */
  importe?: number
  /** Importe en la caja mayor. */
  mayor?: number
  observacion: string
  comentario?: string
  /** gastos.DBF: a qué se imputa (proveedor, persona, rubro de gasto). */
  gasto?: number
}

export function planMovimientoCaja(e: EntradaMovimiento): Plan {
  if (!e.importe && !e.mayor) throw new Error('El movimiento no tiene importe')
  return {
    accion: 'movimiento de caja',
    pasos: [{
      tipo: 'alta',
      tabla: 'caja',
      fila: {
        CAJ_FECHA_: { fecha: e.fecha }, CAJ_CONCEP: e.concepto.numero, CAJ_IMPORT: e.importe ?? 0, CAJ_INGEGR: e.concepto.ingegr,
        CAJ_OBSERV: e.observacion.trim(), CAJ_COMENT: e.comentario?.trim() ?? '', CAJ_CODGTO: e.gasto ?? 0, CAJ_DOLAR_: e.mayor ?? 0,
      },
    }],
  }
}
