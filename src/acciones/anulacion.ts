// Anulaciones locales de sistema.exe, las dos de las que se tiene el código (botón Anular de cada formulario):
//
//   - Nota de venta: Seek DOC_CLAVE_ → Replace DOC_ANULED With .T. Nada más: la NV no tocó caja, pagos ni stock, así
//     que sus renglones quedan. Solo se anula una NV sin facturar ni cobrar (DOC_PAGADO .F.): las 137 anuladas de 2026
//     lo están todas.
//   - Ajuste de stock: Replace AR_CANT With AR_CANT - AS_CANTID_ y Replace AS_ANULED_ With .T.; si ya estaba anulado,
//     no hace nada.
//
// La orden de pago y el recibo tienen anulaciones que devuelven cheques a cartera y reabren comprobantes, pero su código
// no se pudo leer: quedan sin hacer hasta tener la huella.

import type { Plan } from '../escritor/plan.ts'

export function planAnularNotaDeVenta(clave: string): Plan {
  if (!/^P[ 0-9A-F]{7}$/.test(clave)) throw new Error(`Clave de comprobante inválida: ${JSON.stringify(clave)}`)
  return {
    accion: `anular nota de venta ${clave}`,
    pasos: [{
      tipo: 'cambio', tabla: 'docum',
      donde: { DOC_CLAVE_: clave, DOC_TIPDOC: 'NV', DOC_ANULED: false, DOC_PAGADO: false },
      campos: { DOC_ANULED: true },
    }],
  }
}

/** `numero`: AS_NUMERO_ tal cual está en ajustock (Str(n, 8)); `articulo` y `cantidad`, los del ajuste. */
export type AjusteAAnular = { numero: string; articulo: string; cantidad: number }

export function planAnularAjusteStock(a: AjusteAAnular): Plan {
  if (a.articulo.length !== 7) throw new Error(`Código de artículo inválido: ${JSON.stringify(a.articulo)}`)
  if (!Number.isInteger(a.cantidad) || a.cantidad === 0) throw new Error('El ajuste no tiene cantidad')
  return {
    accion: `anular ajuste de stock ${a.numero.trim()}`,
    pasos: [
      { tipo: 'cambio', tabla: 'ajustock', donde: { AS_NUMERO_: a.numero, AS_ANULED_: false }, campos: { AS_ANULED_: true } },
      { tipo: 'cambio', tabla: 'articulo', donde: { AR_SUCU: a.articulo.slice(0, 1), AR_CODI: a.articulo.slice(1) }, campos: { AR_CANT: { suma: -a.cantidad } } },
    ],
  }
}
