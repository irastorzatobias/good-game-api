// Recibo de cobranza (RE) de un cliente, como lo graba sistema.exe (código descifrado del formulario de cobranza y del
// grabado de formas de pago de REGISTRAR_VENTAS; la caja, deducida de los recibos de 2026).
//
//   - Número: numeros.N_RECIBO; en docum va " " + StrZero(n, 12). Clave interna: codemstr.DOC_CLAV (SUMO_HEX).
//   - recibos: un renglón por comprobante que cancela (total o parcial). Cada comprobante suma lo cobrado en
//     DOC_HOWPAG y, si queda saldado (|total| - |cobrado| <= 0), pasa a DOC_PAGADO .T. (y DOC_UPDATE .F.).
//   - for_pago: un renglón por medio de pago, con FP_VIEWER armado a columnas fijas (tipo, banco, plaza, número,
//     fecha, importe) como lo muestra y lo vuelve a leer el sistema.
//   - cheques: cada cheque recibido, con número interno por mes (CH_INTER) y clave = terminal + Str(RecNo(), 7).
//   - mov_tarj: cada cupón de tarjeta, con la misma clave por número de registro.
//   - caja: un movimiento de ingreso, concepto 2 (cobranza), numerado por día, con el efectivo, los cheques y las
//     tarjetas por separado (las retenciones no entran a la caja).
//   - docum: la cabecera, última (el recibo existe para el sistema cuando tiene cabecera).

import { CLAVE_DOC, type Paso, type Plan, type Valor } from '../escritor/plan.ts'
import { codigo2, mes, NRO_RECIBO, porRegistro as clavePorRegistro, r2, recorte, visor } from './valores.ts'

export type Retencion = 'G' | 'I' | 'O' | 'U'
const RETENCION: Record<Retencion, string> = { G: 'GANANCIAS', I: 'I.V.A.', O: 'INGRESOS BRUTOS', U: 'SUSS' }

export type Pago =
  | { medio: 'efectivo'; importe: number }
  | { medio: 'cheque'; importe: number; banco: string; plaza: string; numero: string; fecha: string; cuitTitular?: string; titular?: string }
  /** `codigo`: tarjetas.TA_CODIGO (1 Visa, 19 Mercado Pago...); `nombre` como figura en el sistema. */
  | { medio: 'tarjeta'; importe: number; tarjeta: { codigo: number; nombre: string }; cupon: string; cuotas?: number; documento?: string; titular?: string }
  | { medio: 'retencion'; importe: number; tipo: Retencion; numero: string }

/** Un comprobante que el recibo cancela. `saldado`: si con este importe queda pagado (lo decide quien arma la entrada). */
export type Aplicacion = { tipo: string; numero: string; importe: number; saldado: boolean }

export type EntradaRecibo = {
  cuenta: string
  nombre: string // CLI_NOMBRE: va a la caja y a los cheques
  fecha: string
  fechaCaja: string
  usuario: string
  terminal: { machin: string; maquin: number; sucursal: string }
  pagos: Pago[]
  aplicaciones: Aplicacion[]
}

function formaDePago(p: Pago, clave: Valor, maquin: number, soloEfectivo: boolean): Record<string, Valor> {
  const base = { FP_CODIGO: clave, FP_IMPORT: p.importe, FP_MAQUINA: maquin }
  switch (p.medio) {
    case 'efectivo':
      // Todo en efectivo ("¿Asume la forma de pago como EFECTIVO?"): el formulario lo graba corto y sin terminal. Con
      // otros medios pasa por la pantalla de formas de pago, que lo graba como las demás.
      return soloEfectivo
        ? { ...base, FP_T_PAGO: 'E', FP_VIEWER: 'EFECTIVO', FP_MAQUINA: 0 }
        : { ...base, FP_T_PAGO: 'E', FP_VIEWER: visor('E', '', '', '', undefined, p.importe) }
    case 'cheque':
      return { ...base, FP_T_PAGO: 'C', FP_VIEWER: visor('C', p.banco, p.plaza, p.numero, p.fecha, p.importe), FP_CUIT_T_: p.cuitTitular ?? '', FP_NOM_T_: recorte(p.titular ?? '', 20).trimEnd() }
    case 'tarjeta':
      return {
        ...base, FP_T_PAGO: 'T', FP_VIEWER: visor('T', p.tarjeta.nombre, 'CUPON Nº', p.cupon, undefined, p.importe),
        FP_CUIT_T_: p.documento ?? '', FP_NOM_T_: recorte(p.titular ?? '', 20).trimEnd(), FP_COD_TAR: p.tarjeta.codigo, FP_COD_BCO: codigo2(p.cuotas ?? 0),
      }
    case 'retencion':
      return { ...base, FP_T_PAGO: p.tipo, FP_VIEWER: visor(p.tipo, 'RETENCION', RETENCION[p.tipo], p.numero, undefined, p.importe) }
  }
}

export function planRecibo(e: EntradaRecibo): Plan {
  if (!e.pagos.length) throw new Error('El recibo no tiene formas de pago')
  for (const p of e.pagos) if (!(p.importe > 0)) throw new Error('Cada forma de pago tiene que tener un importe mayor que cero')
  const total = r2(e.pagos.reduce((s, p) => s + p.importe, 0))
  const aplicado = r2(e.aplicaciones.reduce((s, a) => s + a.importe, 0))
  if (aplicado - total > 0.005) throw new Error('Se aplica más de lo que se cobra')
  // Una nota de crédito se aplica en negativo.
  for (const a of e.aplicaciones) if (!a.importe) throw new Error(`Importe inválido para ${a.tipo} ${a.numero}`)

  const clave: Valor = { contador: 'clave', formato: CLAVE_DOC }
  const numero: Valor = { contador: 'numero', formato: NRO_RECIBO }
  const comprobante: Valor = { contador: 'numero', formato: { ...NRO_RECIBO, prefijo: 'RE ' } }
  const porRegistro = clavePorRegistro(e.terminal.machin)
  const cheques = e.pagos.filter((p) => p.medio === 'cheque')
  const pasos: Paso[] = [
    { tipo: 'contador', nombre: 'clave', tabla: 'codemstr', campo: 'DOC_CLAV' },
    { tipo: 'contador', nombre: 'numero', tabla: 'numeros', campo: 'N_RECIBO' },
    { tipo: 'siguiente', nombre: 'caja', tabla: 'caja', campo: 'CAJ_CODIGO', periodo: { fecha: 'CAJ_FECHA_', desde: e.fechaCaja, hasta: e.fechaCaja } },
  ]
  if (cheques.length) pasos.push({ tipo: 'siguiente', nombre: 'interno', tabla: 'cheques', campo: 'CH_INTER', periodo: { fecha: 'CH_FECHA', ...mes(e.fecha) } })

  for (const a of e.aplicaciones) {
    pasos.push({ tipo: 'alta', tabla: 'recibos', fila: { RE_CLAVE__: clave, RE_TIPODOC: a.tipo, RE_NRO_DOC: a.numero, RE_IMPORTE: a.importe, RE_MAQUINA: e.terminal.maquin } })
    pasos.push({
      tipo: 'cambio', tabla: 'docum', donde: { DOC_CLIPRO: 'C', DOC_CUENTA: e.cuenta, DOC_TIPDOC: a.tipo, DOC_NRODOC: a.numero },
      campos: { DOC_HOWPAG: { suma: a.importe }, ...(a.saldado ? { DOC_PAGADO: true, DOC_UPDATE: false } : {}) },
    })
  }
  const soloEfectivo = e.pagos.length === 1 && e.pagos[0].medio === 'efectivo'
  e.pagos.forEach((p) => pasos.push({ tipo: 'alta', tabla: 'for_pago', fila: formaDePago(p, clave, e.terminal.maquin, soloEfectivo) }))
  cheques.forEach((p, i) => {
    if (p.medio !== 'cheque') return
    pasos.push({
      tipo: 'alta', tabla: 'cheques',
      fila: {
        CH_SUCUR: e.terminal.sucursal, CH_RECIB: comprobante, CH_INTER: { contador: 'interno', mas: i }, CH_FECHA: { fecha: e.fecha },
        CH_FECCH: { fecha: p.fecha }, CH_BANCO: recorte(p.banco, 15).trimEnd(), CH_PLAZA: recorte(p.plaza, 15).trimEnd(), CH_NUMER: recorte(p.numero, 15).trimEnd(),
        CH_CLIEN: recorte(e.cuenta, 6), CH_NOMBR: recorte(e.nombre, 20), CH_IMPOR: p.importe, CH_NOM_T: recorte(p.titular ?? '', 25).trimEnd(), CH_CUITT: p.cuitTitular ?? '',
        CH_CLAVE_: porRegistro(`cheque${i}`),
      },
    })
  })
  e.pagos.forEach((p, i) => {
    if (p.medio !== 'tarjeta') return
    pasos.push({
      tipo: 'alta', tabla: 'mov_tarj',
      fila: {
        CP_CODIGO: comprobante, CP_BANCO_: codigo2(p.tarjeta.codigo), CP_FECHA_: { fecha: e.fecha }, CP_CARGA_: { fecha: e.fecha },
        CP_NUMERO: recorte(p.cupon, 15).trimEnd(), CP_D_N_I_: p.documento ?? '', CP_CONCEP: recorte(e.nombre, 20), CP_IMPORT: p.importe,
        CP_KEYDOC: clave, CP_CLAVE_: porRegistro(`cupon${i}`), CP_CANTCUO: p.cuotas ?? 0,
      },
    })
  })
  const suma = (m: Pago['medio'][]) => r2(e.pagos.filter((p) => m.includes(p.medio)).reduce((s, p) => s + p.importe, 0))
  pasos.push({
    tipo: 'alta', tabla: 'caja',
    fila: {
      CAJ_CODIGO: { contador: 'caja' }, CAJ_FECHA_: { fecha: e.fechaCaja }, CAJ_CONCEP: 2, CAJ_IMPORT: suma(['efectivo']),
      CAJ_INGEGR: 'I', CAJ_OBSERV: comprobante, CAJ_COMENT: recorte(e.nombre, 30), CAJ_TARJET: suma(['tarjeta']), CAJ_CHEQUE: suma(['cheque']), CAJ_CLAVE_: clave,
    },
  })
  pasos.push({
    tipo: 'alta', tabla: 'docum',
    fila: {
      DOC_CLIPRO: 'C', DOC_CUENTA: e.cuenta, DOC_FECEMI: { fecha: e.fecha }, DOC_FECVTO: { fecha: e.fecha }, DOC_TIPDOC: 'RE',
      DOC_NRODOC: numero, DOC_TOTAL_: total, DOC_MACHIN: e.terminal.machin, DOC_USUARI: e.usuario, DOC_CLAVE_: clave,
      DOC_PAGADO: true, DOC_MAQUIN: e.terminal.maquin, DOC_F_CAJA: { fecha: e.fechaCaja }, DOC_SUCURS: e.terminal.sucursal,
    },
  })
  return { accion: 'recibo de cobranza', pasos }
}
