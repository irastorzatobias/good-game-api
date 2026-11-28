// Depósito bancario, como lo graba sistema.exe. Deducido de los 2.536 depósitos de 2026: cada boleta lleva un solo tipo
// de valor (cupones de tarjeta, cheques de terceros, efectivo de la caja del día o efectivo de la caja mayor).
//
//   - Número de boleta: bancos.BA_DEPBOL del banco (guarda el próximo); en deposito va como Str(n, 10).
//   - Clave del depósito: code_dep.DOC_CLAV ("P" + hexadecimal, como la de los comprobantes, pero su propio contador).
//   - deposito: la cabecera, con la fecha y el importe que acredita el banco (puede ser menos que lo depositado:
//     comisiones de las tarjetas).
//   - dep_cuer: un renglón por valor (cupón o cheque), o uno solo con el efectivo.
//   - mov_tarj / cheques: cada cupón o cheque depositado sale de cartera (destino y fecha de salida). Solo se toma si
//     sigue en cartera: un valor ya depositado no se deposita dos veces.
//   - caja: un egreso, concepto 11, numerado por día; el importe va en la columna del valor (efectivo, tarjetas,
//     cheques o caja mayor). CAJ_OBSERV = código de banco + número de boleta.

import { CLAVE_DOC, type Formato, type Paso, type Plan, type Valor } from '../escritor/plan.ts'
import { codigo2, r2, recorte } from './valores.ts'

/** Un cupón en cartera (mov_tarj sin destino). `clave`: CP_CLAVE_; `tarjeta`: tarjetas.TAR_TIPO. */
export type Cupon = { clave: string; tarjeta: string; concepto: string; numero: string; importe: number }
/** Un cheque de terceros en cartera (cheques sin destino). `clave`: CH_CLAVE_. */
export type ChequeCartera = { clave: string; banco: string; plaza: string; numero: string; fecha: string; importe: number }

export type ValoresDeposito =
  | { tipo: 'tarjetas'; cupones: Cupon[] }
  | { tipo: 'cheques'; cheques: ChequeCartera[] }
  /** Efectivo de la caja del día. */
  | { tipo: 'efectivo'; importe: number }
  /** Efectivo de la caja mayor. */
  | { tipo: 'mayor'; importe: number }

export type EntradaDeposito = {
  fecha: string
  /** DP_F_ACRE: cuándo lo acredita el banco. El sistema propone el día siguiente. */
  acreditacion: string
  /** bancos.BA_CODIGO y BA_NOMBRE. */
  banco: { codigo: string; nombre: string }
  /** Lo que acredita el banco; sin dato, lo depositado. */
  acreditado?: number
  valores: ValoresDeposito
}

/** El número de boleta en deposito: Str(n, 10). */
const BOLETA: Formato = { base: 10, largo: 10, relleno: ' ', prefijo: '' }

export function totalDeposito(v: ValoresDeposito) {
  switch (v.tipo) {
    case 'tarjetas': return r2(v.cupones.reduce((s, c) => s + c.importe, 0))
    case 'cheques': return r2(v.cheques.reduce((s, c) => s + c.importe, 0))
    default: return r2(v.importe)
  }
}

/** Los renglones de dep_cuer: uno por valor, o uno con el efectivo. */
function renglones(v: ValoresDeposito, clave: Valor): Record<string, Valor>[] {
  const base = { DC_DOCKEY: clave }
  switch (v.tipo) {
    case 'tarjetas':
      return v.cupones.map((c) => ({
        ...base, DC_T_PAGO: 'T', DC_BANCO_: recorte(c.tarjeta, 15).trimEnd(), DC_PLAZA_: recorte(c.concepto, 15).trimEnd(),
        DC_NUMERO: recorte(c.numero, 17).trimEnd(), DC_IMPORT: c.importe,
      }))
    case 'cheques':
      return v.cheques.map((c) => ({
        ...base, DC_T_PAGO: 'C', DC_BANCO_: recorte(c.banco, 15).trimEnd(), DC_PLAZA_: recorte(c.plaza, 15).trimEnd(),
        DC_NUMERO: recorte(c.numero, 17).trimEnd(), DC_FECCHQ: { fecha: c.fecha }, DC_IMPORT: c.importe,
      }))
    case 'efectivo':
      return [{ ...base, DC_T_PAGO: 'E', DC_BANCO_: 'EFECTIVO', DC_IMPORT: v.importe }]
    case 'mayor':
      return [{ ...base, DC_T_PAGO: 'D', DC_BANCO_: 'EFVO MAYOR', DC_IMPORT: v.importe }]
  }
}

/** La columna de la caja en la que sale el depósito. */
const COLUMNA_CAJA = { tarjetas: 'CAJ_TARJET', cheques: 'CAJ_CHEQUE', efectivo: 'CAJ_IMPORT', mayor: 'CAJ_DOLAR_' } as const

export function planDeposito(e: EntradaDeposito): Plan {
  const v = e.valores
  const cantidad = v.tipo === 'tarjetas' ? v.cupones.length : v.tipo === 'cheques' ? v.cheques.length : 1
  if (!cantidad) throw new Error('El depósito no tiene valores')
  const total = totalDeposito(v)
  if (!(total > 0)) throw new Error('El depósito tiene que tener un importe mayor que cero')
  const valores = v.tipo === 'tarjetas' ? v.cupones : v.tipo === 'cheques' ? v.cheques : []
  if (new Set(valores.map((x) => x.clave)).size !== valores.length) throw new Error('Hay un valor repetido en el depósito')
  if (e.acreditacion < e.fecha) throw new Error('La acreditación no puede ser anterior al depósito')
  const acreditado = r2(e.acreditado ?? total)
  if (!(acreditado > 0) || acreditado - total > 0.005) throw new Error('Lo acreditado tiene que ser mayor que cero y no más que lo depositado')

  const banco = codigo2(e.banco.codigo)
  const clave: Valor = { contador: 'clave', formato: CLAVE_DOC }
  const boleta = (f: Partial<Formato> = {}): Valor => ({ contador: 'boleta', formato: { ...BOLETA, ...f } })
  const pasos: Paso[] = [
    { tipo: 'contador', nombre: 'clave', tabla: 'code_dep', campo: 'DOC_CLAV' },
    { tipo: 'contador', nombre: 'boleta', tabla: 'bancos', campo: 'BA_DEPBOL', donde: { BA_CODIGO: banco } },
    { tipo: 'siguiente', nombre: 'caja', tabla: 'caja', campo: 'CAJ_CODIGO', periodo: { fecha: 'CAJ_FECHA_', desde: e.fecha, hasta: e.fecha } },
  ]
  // Cada valor sale de cartera; si ya no está en cartera (lo depositó otra terminal), el plan falla y se deshace.
  if (v.tipo === 'tarjetas') {
    for (const c of v.cupones) {
      pasos.push({ tipo: 'cambio', tabla: 'mov_tarj', donde: { CP_CLAVE_: c.clave, CP_DESTIN: '' }, campos: { CP_DESTIN: recorte(e.banco.nombre, 30), CP_FECSAL: { fecha: e.fecha } } })
    }
  } else if (v.tipo === 'cheques') {
    for (const c of v.cheques) {
      pasos.push({
        tipo: 'cambio', tabla: 'cheques', donde: { CH_CLAVE_: c.clave, CH_DESTI: '' },
        campos: { CH_DESTI: boleta({ prefijo: 'Bol', sufijo: `, Bco ${e.banco.codigo.trim()}` }), CH_FECSA: { fecha: e.fecha }, CH_SALID: true },
      })
    }
  }
  for (const fila of renglones(v, clave)) pasos.push({ tipo: 'alta', tabla: 'dep_cuer', fila })
  pasos.push({
    tipo: 'alta', tabla: 'caja',
    fila: {
      CAJ_CODIGO: { contador: 'caja' }, CAJ_FECHA_: { fecha: e.fecha }, CAJ_CONCEP: 11, CAJ_INGEGR: 'E', CAJ_OBSERV: boleta({ prefijo: banco }),
      CAJ_COMENT: recorte(e.banco.nombre, 30), CAJ_IMPORT: 0, CAJ_TARJET: 0, CAJ_CHEQUE: 0, CAJ_DOLAR_: 0, [COLUMNA_CAJA[v.tipo]]: total, CAJ_CLAVE_: clave,
    },
  })
  pasos.push({
    tipo: 'alta', tabla: 'deposito',
    fila: {
      DP_BANCOS: banco, DP_F_ACRE: { fecha: e.acreditacion }, DP_FECDEP: { fecha: e.fecha }, DP_NROBOL: boleta(), DP_ACREDI: acreditado, DP_KEYDOC: clave,
    },
  })
  return { accion: 'depósito bancario', pasos }
}
