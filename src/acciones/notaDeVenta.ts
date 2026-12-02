// Nota de venta (NV) y presupuesto (PR) tal como los escribe sistema.exe: comparten el grabado de REGISTRAR_VENTAS y
// solo cambian el tipo, el contador del número y el estado inicial (la NV nace pagada, el PR no). Deducido de los NV/PR
// reales de 2026 y verificado contra ellos con `node scripts/verificar-nv.ts` / `verificar-presupuesto.ts`; el código
// fuente descifrado del grabado lo confirma (docs/reverse).
//
// Escribe: los renglones en doccuer (y su texto libre en doctexto) y la cabecera en docum, que va última: un comprobante
// existe para el sistema cuando tiene cabecera, así que si algo falla a mitad no queda una NV a medias a la vista.
// Usa dos contadores: la clave interna (codemstr.DOC_CLAV, compartida por tipo de comprobante) y el número visible
// (numeros.N_NOTAVTA o numeros.N_PRESUP).
// No toca caja, formas de pago ni stock: eso pasa cuando el local factura o cobra.

import { CLAVE_DOC, type Formato, type Paso, type Plan, type Valor } from '../escritor/plan.ts'
import { r2 } from './valores.ts'

export type RenglonNv = {
  /** Código compuesto del artículo como en doccuer ("1  2102"), o ausente para un renglón de texto libre. */
  articulo?: string
  /** Descripción de un renglón de texto libre (hasta 55 caracteres): va a doctexto. */
  texto?: string
  cantidad: number
  /** Precio unitario final, con IVA, como lo carga el vendedor. */
  precio: number
  tasaIva: number
  bonificacion?: number
}

export type EntradaNv = {
  cuenta: string // CLI_CODIGO tal cual ("1   213")
  fecha: string // AAAA-MM-DD
  usuario: string // quien la hace, como en sistema.exe
  puntoDeVenta: string // las 4 cifras del número: X<pv><número>
  lista: number // lista de precios usada (DOC_CUOTAS: 1, 2 o 3)
  dolar: number // cotización vigente
  observacion?: string
  bonificacion?: number // % sobre el total (DOC_PORBON)
  /** Estado con el que nace. Solo lo usa la NV (nace pagada); el PR nace siempre sin pagar. */
  pagado?: boolean
  terminal: { machin: string; maquin: number; sucursal: string } // la máquina que la registra (config.DBF: CFG_MAQUIN)
  renglones: RenglonNv[]
}

/** Los tipos de venta que comparten el grabado de REGISTRAR_VENTAS sin tocar caja, stock ni AFIP. */
const TIPO = {
  NV: { tipdoc: 'NV', contador: 'N_NOTAVTA', accion: 'nota de venta', nacePagada: true },
  PR: { tipdoc: 'PR', contador: 'N_PRESUP', accion: 'presupuesto', nacePagada: false },
} as const

const numeroNv = (pv: string): Formato => ({ base: 10, largo: 8, relleno: '0', prefijo: `X${pv}` })

/**
 * Neto e IVA por tasa, como los calcula sistema.exe: el neto de cada renglón se redondea a centavos y se suma por tasa,
 * el IVA es el neto por la tasa (redondeado) y el total es la suma de netos e IVA (por eso 4000 queda 4000.01).
 * La tasa del primer renglón va en el primer par de campos (DOC_NETO_1/DOC_TASIVA).
 * Coincide con el 95% de las NV de 2026; el resto son netos o totales retocados a mano en el sistema.
 */
export function impuestos(renglones: RenglonNv[], bonificacion = 0) {
  const factor = 1 - bonificacion / 100
  const netoPorTasa = new Map<number, number>()
  for (const r of renglones) {
    const bruto = r.cantidad * r.precio * (1 - (r.bonificacion ?? 0) / 100) * factor
    netoPorTasa.set(r.tasaIva, (netoPorTasa.get(r.tasaIva) ?? 0) + r2(bruto / (1 + r.tasaIva / 100)))
  }
  if (netoPorTasa.size > 2) throw new Error('Una nota de venta admite hasta dos tasas de IVA')
  const tasas = [...netoPorTasa].map(([tasa, suma]) => {
    const neto = r2(suma)
    return { tasa, neto, iva: r2((neto * tasa) / 100) }
  })
  return { total: r2(tasas.reduce((s, t) => s + t.neto + t.iva, 0)), tasas }
}

export function planVenta(e: EntradaNv, tipo: keyof typeof TIPO): Plan {
  if (!e.renglones.length) throw new Error('La nota de venta no tiene renglones')
  for (const r of e.renglones) {
    if (!r.articulo && !r.texto) throw new Error('Cada renglón lleva un artículo o un texto')
    if (!(r.cantidad > 0)) throw new Error('Cantidad inválida')
  }
  const t = TIPO[tipo]
  const clave: Valor = { contador: 'clave', formato: CLAVE_DOC }
  const { total, tasas } = impuestos(e.renglones, e.bonificacion)
  const [t1, t2] = tasas
  const pasos: Paso[] = [
    { tipo: 'contador', nombre: 'clave', tabla: 'codemstr', campo: 'DOC_CLAV' },
    { tipo: 'contador', nombre: 'numero', tabla: 'numeros', campo: t.contador },
  ]
  e.renglones.forEach((r, i) => {
    pasos.push({
      tipo: 'alta',
      tabla: 'doccuer',
      fila: {
        DCC_CLAVE_: clave,
        DCC_ARTICU: r.articulo ?? 'TEXTO_',
        DCC_CANTID: r.cantidad,
        DCC_PRECIO: r.precio,
        DCC_TASIVA: r.tasaIva,
        DCC_BONIFI: r.bonificacion ?? 0,
        DCC_MAQUIN: e.terminal.maquin,
        DCC_ORDREP: false,
      },
    })
    if (r.texto) pasos.push({ tipo: 'alta', tabla: 'doctexto', fila: { DT_CLAVE__: clave, DT_RENGLON: String(i + 1), DT_DESCRIP: r.texto } })
  })
  pasos.push({
    tipo: 'alta',
    tabla: 'docum',
    fila: {
      DOC_CLIPRO: 'C',
      DOC_CUENTA: e.cuenta,
      DOC_FECEMI: { fecha: e.fecha },
      DOC_TIPDOC: t.tipdoc,
      DOC_NRODOC: { contador: 'numero', formato: numeroNv(e.puntoDeVenta) },
      DOC_TOTAL_: total,
      DOC_NETO_1: t1?.neto ?? 0,
      DOC_IVAINS: t1?.iva ?? 0,
      DOC_TASIVA: t1?.tasa ?? 0,
      DOC_NETO_2: t2?.neto ?? 0,
      DOC_IVAIN2: t2?.iva ?? 0,
      DOC_TASIV2: t2?.tasa ?? 0,
      // En cero, no en blanco: el sistema los graba así en toda NV y sus listados los suman.
      DOC_IVARNI: 0,
      DOC_IVARN2: 0,
      DOC_P_PERC: 0,
      DOC_PERCEP: 0,
      DOC_NOGRAV: 0,
      DOC_PERIOD: e.fecha.slice(0, 7).replace('-', ''),
      DOC_CLAVE_: clave,
      DOC_OBSERV: e.observacion ?? '',
      DOC_MACHIN: e.terminal.machin,
      DOC_USUARI: e.usuario,
      DOC_PORBON: e.bonificacion ?? 0,
      DOC_PAGADO: t.nacePagada ? (e.pagado ?? true) : false,
      DOC_MAQUIN: e.terminal.maquin,
      // Como las graba el sistema: el vendedor alineado a la derecha (los códigos de vendedor.dbf son "  5", " 10").
      DOC_VENDE: '  0',
      DOC_F_CAJA: { fecha: e.fecha },
      DOC_CUOTAS: e.lista,
      DOC_DOLAR_: e.dolar,
      DOC_SUCURS: e.terminal.sucursal,
    },
  })
  return { accion: t.accion, pasos }
}

/** Nota de venta (NV): nace pagada, número en numeros.N_NOTAVTA. */
export const planNotaDeVenta = (e: EntradaNv): Plan => planVenta(e, 'NV')

/** Presupuesto (PR): nace sin pagar, número en numeros.N_PRESUP. */
export const planPresupuesto = (e: EntradaNv): Plan => planVenta(e, 'PR')
