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

import { CLAVE_DOC, type Formato, type Paso, type Plan, type Valor } from '../escritor/plan.ts'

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

const r2 = (n: number) => Math.round(Number(n.toFixed(10)) * 100) / 100
const pad = (s: string, n: number) => s.slice(0, n).padEnd(n)
/** Str(n, 10, 2) de FoxPro. */
const str10 = (n: number) => n.toFixed(2).padStart(10)
/** La fecha del visor: DtoC (dd/mm/aa, vacía "  /  /  ") en 10 columnas, alineada a la derecha. */
const dtoc = (f?: string) => (f ? `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(2, 4)}` : '  /  /  ').padStart(10)
/**
 * sistema.exe copia la cuenta y el nombre del cliente a campos más cortos (cheques.CH_CLIEN C6, CH_NOMBR C20,
 * caja.CAJ_COMENT C30, mov_tarj.CP_CONCEP C20) y FoxPro los recorta: se escribe lo mismo.
 */
const recorte = (s: string, n: number) => s.slice(0, n)
/**
 * FP_VIEWER a columnas fijas: tipo (1), banco o tarjeta (3-17), plaza (19-33), número (35-49), fecha (51-60) e importe
 * (62-71). El sistema lo vuelve a leer por posición (SubStr(FP_VIEWER, 35, 15)...). Un número más largo pisa el
 * separador que le sigue, como en los recibos reales ("0001-2026-008406").
 */
function visor(tipo: string, a: string, b: string, c: string, fecha: string | undefined, importe: number) {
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

const NRO_RECIBO: Formato = { base: 10, largo: 12, relleno: '0', prefijo: ' ' }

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
      return { ...base, FP_T_PAGO: 'C', FP_VIEWER: visor('C', p.banco, p.plaza, p.numero, p.fecha, p.importe), FP_CUIT_T_: p.cuitTitular ?? '', FP_NOM_T_: p.titular ?? '' }
    case 'tarjeta':
      return {
        ...base, FP_T_PAGO: 'T', FP_VIEWER: visor('T', p.tarjeta.nombre, 'CUPON Nº', p.cupon, undefined, p.importe),
        FP_CUIT_T_: p.documento ?? '', FP_NOM_T_: p.titular ?? '', FP_COD_TAR: p.tarjeta.codigo, FP_COD_BCO: String(p.cuotas ?? 0),
      }
    case 'retencion':
      return { ...base, FP_T_PAGO: p.tipo, FP_VIEWER: visor(p.tipo, 'RETENCION', RETENCION[p.tipo], p.numero, undefined, p.importe) }
  }
}

/** Primer y último día del mes de una fecha AAAA-MM-DD. */
function mes(fecha: string) {
  const [a, m] = fecha.split('-').map(Number)
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate()
  return { desde: `${fecha.slice(0, 7)}-01`, hasta: `${fecha.slice(0, 7)}-${String(ultimo).padStart(2, '0')}` }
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
  const letra = e.terminal.machin.slice(-1)
  const porRegistro = (registro: string): Valor => ({ registro, formato: { base: 10, largo: 7, relleno: ' ', prefijo: letra } })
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
        CH_FECCH: { fecha: p.fecha }, CH_BANCO: pad(p.banco, 15).trimEnd(), CH_PLAZA: pad(p.plaza, 15).trimEnd(), CH_NUMER: pad(p.numero, 15).trimEnd(),
        CH_CLIEN: recorte(e.cuenta, 6), CH_NOMBR: recorte(e.nombre, 20), CH_IMPOR: p.importe, CH_NOM_T: p.titular ?? '', CH_CUITT: p.cuitTitular ?? '',
        CH_CLAVE_: porRegistro(`cheque${i}`),
      },
    })
  })
  e.pagos.forEach((p, i) => {
    if (p.medio !== 'tarjeta') return
    pasos.push({
      tipo: 'alta', tabla: 'mov_tarj',
      fila: {
        CP_CODIGO: comprobante, CP_BANCO_: String(p.tarjeta.codigo).padStart(2), CP_FECHA_: { fecha: e.fecha }, CP_CARGA_: { fecha: e.fecha },
        CP_NUMERO: pad(p.cupon, 15).trimEnd(), CP_D_N_I_: p.documento ?? '', CP_CONCEP: recorte(e.nombre, 20), CP_IMPORT: p.importe,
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
