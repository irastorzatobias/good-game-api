// Órdenes de reparación (servicio técnico) como las graba sistema.exe. Deducido de las órdenes de 2026 y del código
// descifrado del alta de equipos (EQUIPOS.Init: Go Bottom, Val(EQ_NUMERO_) + 1, Str(n, 8)).
//
// Ingreso: la orden (ord_repa) nace "DD" (en depósito), en el taller ("T"), con fecha y hora de ingreso y la fecha
// prometida. Va sobre un equipo del cliente (equipos); si es nuevo, se da de alta en el mismo plan.
// Después la orden avanza con cambios sobre su registro: la toma un técnico ("XX"), se presupuesta, se termina ("RR")
// y se entrega ("EE"); "AA" es anulada. Los materiales usados van a or_mater. Nada de esto toca stock ni caja: eso pasa
// cuando se factura la orden (ord_fact une la orden con el comprobante).

import type { Paso, Plan, Valor } from '../escritor/plan.ts'

const NUM8 = { base: 10, largo: 8, relleno: ' ', prefijo: '' } as const
const str = (n: number | string, largo: number) => String(n).trim().padStart(largo)

export type EquipoNuevo = {
  /** PRODMARC.PR_CODART: el modelo (artículo + marca) que eligen en sistema.exe; no es PRODUCTO.PR_CODIGO. */
  producto: string
  serie?: string
  color?: string
  observacion?: string
}

export type EntradaIngreso = {
  cliente: string // CLI_CODIGO tal cual
  /** Número de un equipo del cliente, o los datos de uno nuevo. */
  equipo: { numero: string } | EquipoNuevo
  falla: string
  /** Hasta dos líneas más de falla (OR_FALLA1_, OR_FALLA2_). */
  fallaMas?: [string?, string?]
  accesorios?: string
  fecha: string // AAAA-MM-DD
  hora: string // HH:MM
  prometida: { fecha: string; hora: string }
  /** Dónde se repara: en el taller (T, lo normal) o a domicilio (D). */
  lugar?: 'T' | 'D'
}

export function planIngresoOrden(e: EntradaIngreso): Plan {
  if (!e.falla.trim()) throw new Error('Falta la falla del equipo')
  const pasos: Paso[] = [{ tipo: 'siguiente', nombre: 'orden', tabla: 'ord_repa', campo: 'OR_NUMERO_', tag: 'NUMERO' }]
  let equipo: Valor
  if ('numero' in e.equipo) {
    equipo = str(e.equipo.numero, 8)
  } else {
    pasos.push({ tipo: 'siguiente', nombre: 'equipo', tabla: 'equipos', campo: 'EQ_NUMERO_', tag: 'NUMERO' })
    equipo = { contador: 'equipo', formato: NUM8 }
    pasos.push({
      tipo: 'alta',
      tabla: 'equipos',
      fila: {
        EQ_NUMERO_: equipo, EQ_CLIENTE: e.cliente, EQ_PRODUCT: str(e.equipo.producto, 6),
        EQ_SERIE__: e.equipo.serie?.trim() ?? '', EQ_COLOR__: e.equipo.color?.trim().toUpperCase() ?? '',
        EQ_OBSERVA: e.equipo.observacion?.trim() ?? '',
      },
    })
  }
  pasos.push({
    tipo: 'alta',
    tabla: 'ord_repa',
    fila: {
      OR_NUMERO_: { contador: 'orden', formato: NUM8 },
      OR_FEC_ING: { fecha: e.fecha },
      OR_HOR_ING: e.hora,
      OR_EQUIPO_: equipo,
      OR_CLIENTE: e.cliente,
      OR_ACCESOR: e.accesorios?.trim() ?? '',
      OR_FALLA__: e.falla.trim(),
      OR_FALLA1_: e.fallaMas?.[0]?.trim() ?? '',
      OR_FALLA2_: e.fallaMas?.[1]?.trim() ?? '',
      OR_FEC_PRO: { fecha: e.prometida.fecha },
      OR_HOR_PRO: e.prometida.hora,
      OR_ESTADO_: 'DD',
      OR_LUGAR__: e.lugar ?? 'T',
    },
  })
  return { accion: 'ingreso de orden de reparación', pasos }
}

/** Lo que cambia en la orden en cada paso del taller. */
export type CambioOrden =
  /** Un técnico la toma: pasa a reparación. */
  | { paso: 'tomar'; tecnico: number; fecha: string; hora: string }
  /** Presupuesto para el cliente (importe y hasta cuatro líneas de detalle). */
  | { paso: 'presupuestar'; total: number; detalle?: string[] }
  /** Terminada: reparada (o sin solución), con el informe y la mano de obra. */
  | { paso: 'terminar'; fecha: string; hora: string; informe: string[]; manoDeObra?: number }
  /** Entregada al cliente. */
  | { paso: 'entregar'; fecha: string; hora: string }
  | { paso: 'anular' }

/** Estado desde el que se puede dar cada paso, y al que lleva. */
const TRANSICION = {
  tomar: { desde: ['DD'], hasta: 'XX' },
  presupuestar: { desde: ['DD', 'XX'], hasta: null },
  terminar: { desde: ['XX'], hasta: 'RR' },
  entregar: { desde: ['RR'], hasta: 'EE' },
  anular: { desde: ['DD', 'XX', 'RR'], hasta: 'AA' },
} as const

export const estadosPermitidos = (paso: CambioOrden['paso']) => TRANSICION[paso].desde as readonly string[]

export function planCambioOrden(numero: string, c: CambioOrden): Plan {
  const lineas = (l: string[] | undefined, n: number) => {
    if ((l?.length ?? 0) > n) throw new Error(`Hasta ${n} líneas`)
    return l ?? []
  }
  const campos: Record<string, Valor> = {}
  const hasta = TRANSICION[c.paso].hasta
  if (hasta) campos.OR_ESTADO_ = hasta
  if (c.paso === 'tomar') Object.assign(campos, { OR_TECNICO: str(c.tecnico, 2), OR_FEC_INI: { fecha: c.fecha }, OR_HOR_INI: c.hora })
  if (c.paso === 'presupuestar') {
    if (!(c.total > 0)) throw new Error('El presupuesto tiene que ser mayor que cero')
    const d = lineas(c.detalle, 4)
    Object.assign(campos, { OR_PRE_TOT: c.total }, ...[0, 1, 2, 3].map((i) => ({ [`OR_OBSPRE${i + 1}`]: d[i]?.trim() ?? '' })))
  }
  if (c.paso === 'terminar') {
    const d = lineas(c.informe, 3)
    Object.assign(campos, { OR_FEC_FIN: { fecha: c.fecha }, OR_HOR_FIN: c.hora }, ...[0, 1, 2].map((i) => ({ [`OR_OBSREP${i + 1}`]: d[i]?.trim() ?? '' })))
    if (c.manoDeObra !== undefined) campos.OR_I_MOBRA = c.manoDeObra
  }
  if (c.paso === 'entregar') Object.assign(campos, { OR_FEC_ENT: { fecha: c.fecha }, OR_HOR_ENT: c.hora })
  return { accion: `orden de reparación: ${c.paso}`, pasos: [{ tipo: 'cambio', tabla: 'ord_repa', donde: { OR_NUMERO_: str(numero, 8) }, campos }] }
}

export type Material = { articulo: string; cantidad: number; precio: number; tasaIva: number; tecnico?: number }

/** Materiales usados en la orden (or_mater): un registro por artículo. */
export function planMaterialesOrden(numero: string, materiales: Material[]): Plan {
  if (!materiales.length) throw new Error('No hay materiales')
  return {
    accion: 'materiales de la orden',
    pasos: materiales.map((m) => {
      if (!Number.isInteger(m.cantidad) || m.cantidad < 1) throw new Error('Cantidad inválida')
      return {
        tipo: 'alta' as const,
        tabla: 'or_mater',
        fila: {
          OM_NUMERO_: str(numero, 8), OM_ARTICUL: m.articulo, OM_PRECIO_: m.precio, OM_CANTID_: m.cantidad, OM_TASAIVA: m.tasaIva,
          ...(m.tecnico !== undefined ? { OM_TECNICO: m.tecnico } : {}),
        },
      }
    }),
  }
}
