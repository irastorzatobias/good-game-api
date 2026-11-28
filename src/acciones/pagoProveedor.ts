// Orden de pago a un proveedor (RE con DOC_CLIPRO "P"), como la graba sistema.exe (código descifrado de la confirmación
// de la orden de pago; las formas de pago, los cheques entregados y los propios, deducidos de las órdenes de 2026).
//
//   - Número: numeros.N_ORDPAGO; en docum va " " + StrZero(n, 12). Clave interna: codemstr.DOC_CLAV (SUMO_HEX).
//   - recibos: un renglón por lo que cancela. Los comprobantes del proveedor suman lo pagado en DOC_HOWPAG y, saldados,
//     pasan a DOC_PAGADO .T. (y DOC_UPDATE .F.); los ajustes de cuenta corriente (AN) también son comprobantes. El saldo
//     a favor (AF, "SALDO A FAVOR") va como renglón, en negativo cuando se consume, pero no tiene comprobante.
//   - La cabecera lleva en DOC_NETO_1 el neto gravado de lo cancelado (base de la retención de ganancias).
//   - for_pago: un renglón por forma de pago con el visor a columnas fijas; el vuelto va en negativo.
//   - cheques: los de terceros que se entregan quedan con destino (el proveedor), fecha de salida y salido.
//   - chqprop: cada cheque propio (o transferencia) del banco que se emite.
//   - caja: un egreso concepto 4, numerado por día, si lo que sale por caja (todo menos los cheques propios) es mayor
//     que cero; el efectivo de la caja mayor va aparte (CAJ_DOLAR_).
//
// No calcula la retención de ganancias: sistema.exe la practica solo a proveedores con alícuota y base configuradas
// (PR_ALIRETG, PR_BASRETG), y hoy ninguno las tiene. Quien arma la entrada tiene que rechazar esos proveedores.

import { CLAVE_DOC, type Paso, type Plan, type Valor } from '../escritor/plan.ts'
import { codigo2, NRO_RECIBO, porRegistro as clavePorRegistro, r2, recorte, visor } from './valores.ts'

export type PagoProveedor =
  /** `mayor`: sale de la caja mayor (for_pago "D", EFVO MAYOR) en vez de la caja del día. */
  | { medio: 'efectivo'; importe: number; mayor?: boolean }
  /** Un cheque de terceros en cartera, que se le entrega al proveedor. `clave`: cheques.CH_CLAVE_. */
  | { medio: 'chequeTercero'; importe: number; clave: string; banco: string; plaza: string; numero: string; fecha: string; cuitTitular?: string; titular?: string }
  /** Cheque propio o transferencia de una cuenta del local (bancos). `fecha`: la del cheque. */
  | { medio: 'chequePropio'; importe: number; banco: { codigo: string; nombre: string; sucursal: string }; numero: string; fecha: string }
  /** Lo que el proveedor devuelve (centavos, normalmente): se escribe en negativo. `importe` va en positivo. */
  | { medio: 'vuelto'; importe: number }

/**
 * Lo que la orden cancela. Los comprobantes del proveedor (FC, NC, ND, AN...) se actualizan; el saldo a favor
 * (`comprobante: false`) solo queda como renglón. `neto`: el neto gravado de lo cancelado (ver netoCancelado).
 */
export type AplicacionProveedor = { tipo: string; numero: string; importe: number; neto: number } & ({ comprobante: true; saldado: boolean } | { comprobante: false })

export type EntradaPagoProveedor = {
  cuenta: string
  nombre: string // PR_NOMBRE: va a la caja, a los cheques entregados y a los propios
  fecha: string
  fechaCaja: string
  usuario: string
  terminal: { machin: string; maquin: number; sucursal: string }
  pagos: PagoProveedor[]
  aplicaciones: AplicacionProveedor[]
}

/**
 * El neto gravado de lo que se cancela de un renglón, como lo calcula sistema.exe al listar lo pendiente: el neto del
 * comprobante (DOC_NETO_1 + DOC_NETO_2) en proporción al saldo, redondeado a centavos, y de eso la parte que se cancela.
 * El saldo a favor, que no es un comprobante, vale su importe sin IVA (/ 1,21), también a centavos.
 * `haber`: el comprobante resta (NC): saldo y neto van en negativo, como el importe cancelado.
 */
export function netoCancelado(importe: number, comprobante?: { total: number; pagado: number; neto: number; haber: boolean }): number {
  if (!comprobante) return r2(importe / 1.21)
  const { total, pagado, neto, haber } = comprobante
  const signo = haber ? -1 : 1
  const saldo = r2((total - pagado) * signo)
  if (!total || !saldo) return 0
  const netoSaldo = r2(neto * ((total - pagado) * 100 / total) / 100 * signo)
  return netoSaldo * (importe * 100 / saldo) / 100
}

function formaDePago(p: PagoProveedor, clave: Valor, maquin: number): Record<string, Valor> {
  const base = { FP_CODIGO: clave, FP_MAQUINA: maquin }
  switch (p.medio) {
    case 'efectivo':
      return p.mayor
        ? { ...base, FP_T_PAGO: 'D', FP_IMPORT: p.importe, FP_VIEWER: visor('D', 'EFVO MAYOR', '', '', undefined, p.importe) }
        : { ...base, FP_T_PAGO: 'E', FP_IMPORT: p.importe, FP_VIEWER: visor('E', 'EFECTIVO', '', '', undefined, p.importe) }
    case 'chequeTercero':
      return {
        ...base, FP_T_PAGO: 'C', FP_IMPORT: p.importe, FP_VIEWER: visor('C', p.banco, p.plaza, p.numero, p.fecha, p.importe),
        FP_CUIT_T_: p.cuitTitular ?? '', FP_NOM_T_: p.titular ?? '',
      }
    case 'chequePropio':
      return {
        ...base, FP_T_PAGO: 'P', FP_IMPORT: p.importe, FP_VIEWER: visor('P', p.banco.nombre, p.banco.sucursal, p.numero, p.fecha, p.importe),
        FP_COD_BCO: codigo2(p.banco.codigo),
      }
    case 'vuelto':
      return { ...base, FP_T_PAGO: 'V', FP_IMPORT: -p.importe, FP_VIEWER: visor('V', 'VUELTO', '', '', undefined, -p.importe) }
  }
}

/** Lo que el pago mueve en la caja: el efectivo del día (con el vuelto), los cheques entregados y la caja mayor. */
export function enCaja(pagos: PagoProveedor[]) {
  const suma = (f: (p: PagoProveedor) => boolean, signo = (p: PagoProveedor) => (p.medio === 'vuelto' ? -1 : 1)) =>
    r2(pagos.filter(f).reduce((s, p) => s + signo(p) * p.importe, 0))
  return {
    pesos: suma((p) => (p.medio === 'efectivo' && !p.mayor) || p.medio === 'vuelto'),
    cheques: suma((p) => p.medio === 'chequeTercero'),
    mayor: suma((p) => p.medio === 'efectivo' && !!p.mayor),
  }
}

/** Lo neto que se le entrega al proveedor (el vuelto resta). */
export const entregado = (pagos: PagoProveedor[]) => r2(pagos.reduce((s, p) => s + (p.medio === 'vuelto' ? -p.importe : p.importe), 0))

/**
 * Las formas de pago de un comprobante a un proveedor (orden de pago o compra de contado): su renglón en for_pago, los
 * cheques de terceros que salen de cartera y los cheques propios o transferencias que se emiten.
 */
export function pasosDePago(pagos: PagoProveedor[], d: { clave: Valor; nombre: string; fecha: string; terminal: { machin: string; maquin: number } }): Paso[] {
  for (const p of pagos) if (!(p.importe > 0)) throw new Error('Cada forma de pago tiene que tener un importe mayor que cero')
  const porRegistro = clavePorRegistro(d.terminal.machin)
  const pasos: Paso[] = pagos.map((p) => ({ tipo: 'alta', tabla: 'for_pago', fila: formaDePago(p, d.clave, d.terminal.maquin) }))
  pagos.forEach((p, i) => {
    if (p.medio === 'chequeTercero') {
      // Solo uno en cartera: sin destino todavía (los depositados llevan la boleta en CH_DESTI).
      pasos.push({
        tipo: 'cambio', tabla: 'cheques', donde: { CH_CLAVE_: p.clave, CH_DESTI: '' },
        campos: { CH_DESTI: recorte(d.nombre, 20), CH_FECSA: { fecha: d.fecha }, CH_SALID: true },
      })
    } else if (p.medio === 'chequePropio') {
      pasos.push({
        tipo: 'alta', tabla: 'chqprop',
        fila: {
          CP_CODIGO: d.clave, CP_BANCO_: codigo2(p.banco.codigo), CP_FECHA_: { fecha: p.fecha }, CP_CARGA_: { fecha: d.fecha }, CP_NUMERO: recorte(p.numero, 15).trimEnd(),
          CP_CONCEP: recorte(d.nombre, 20), CP_IMPORT: p.importe, CP_NOMBAN: recorte(p.banco.nombre, 15).trimEnd(), CP_CLAVE__: porRegistro(`propio${i}`),
        },
      })
    }
  })
  return pasos
}

export function planPagoProveedor(e: EntradaPagoProveedor): Plan {
  if (!e.pagos.length) throw new Error('La orden de pago no tiene formas de pago')
  for (const a of e.aplicaciones) if (!a.importe) throw new Error(`Importe inválido para ${a.tipo} ${a.numero}`)
  const total = entregado(e.pagos)
  if (!(total > 0)) throw new Error('La orden de pago no entrega nada')

  const clave: Valor = { contador: 'clave', formato: CLAVE_DOC }
  const numero: Valor = { contador: 'numero', formato: NRO_RECIBO }
  const comprobante: Valor = { contador: 'numero', formato: { ...NRO_RECIBO, prefijo: 'RE ' } }
  const caja = enCaja(e.pagos)
  const conCaja = r2(caja.pesos + caja.cheques + caja.mayor) > 0

  const pasos: Paso[] = [
    { tipo: 'contador', nombre: 'clave', tabla: 'codemstr', campo: 'DOC_CLAV' },
    { tipo: 'contador', nombre: 'numero', tabla: 'numeros', campo: 'N_ORDPAGO' },
  ]
  if (conCaja) pasos.push({ tipo: 'siguiente', nombre: 'caja', tabla: 'caja', campo: 'CAJ_CODIGO', periodo: { fecha: 'CAJ_FECHA_', desde: e.fechaCaja, hasta: e.fechaCaja } })

  for (const a of e.aplicaciones) {
    pasos.push({ tipo: 'alta', tabla: 'recibos', fila: { RE_CLAVE__: clave, RE_TIPODOC: a.tipo, RE_NRO_DOC: a.numero, RE_IMPORTE: a.importe, RE_MAQUINA: e.terminal.maquin } })
    if (a.comprobante) {
      pasos.push({
        tipo: 'cambio', tabla: 'docum', donde: { DOC_CLIPRO: 'P', DOC_CUENTA: e.cuenta, DOC_TIPDOC: a.tipo, DOC_NRODOC: a.numero },
        campos: { DOC_HOWPAG: { suma: a.importe }, ...(a.saldado ? { DOC_PAGADO: true, DOC_UPDATE: false } : {}) },
      })
    }
  }
  pasos.push(...pasosDePago(e.pagos, { clave, nombre: e.nombre, fecha: e.fecha, terminal: e.terminal }))
  if (conCaja) {
    pasos.push({
      tipo: 'alta', tabla: 'caja',
      fila: {
        CAJ_CODIGO: { contador: 'caja' }, CAJ_FECHA_: { fecha: e.fechaCaja }, CAJ_CONCEP: 4, CAJ_IMPORT: caja.pesos, CAJ_INGEGR: 'E',
        CAJ_OBSERV: comprobante, CAJ_COMENT: recorte(e.nombre, 30), CAJ_DOLAR_: caja.mayor, CAJ_CHEQUE: caja.cheques, CAJ_CLAVE_: clave,
      },
    })
  }
  pasos.push({
    tipo: 'alta', tabla: 'docum',
    fila: {
      DOC_CLIPRO: 'P', DOC_CUENTA: e.cuenta, DOC_FECEMI: { fecha: e.fecha }, DOC_FECVTO: { fecha: e.fecha }, DOC_TIPDOC: 'RE',
      DOC_NRODOC: numero, DOC_TOTAL_: total, DOC_NETO_1: r2(e.aplicaciones.reduce((s, a) => s + a.neto, 0)),
      DOC_MACHIN: e.terminal.machin, DOC_USUARI: e.usuario, DOC_CLAVE_: clave, DOC_PAGADO: true, DOC_MAQUIN: e.terminal.maquin,
      DOC_F_CAJA: { fecha: e.fechaCaja }, DOC_SUCURS: e.terminal.sucursal,
    },
  })
  return { accion: 'orden de pago', pasos }
}
