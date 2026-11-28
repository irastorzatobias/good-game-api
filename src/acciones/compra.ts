// Comprobante de un proveedor (compra de mercadería o gasto), como lo graban REGISTRAR_COMPRAS y REGISTRAR_GASTOS de
// sistema.exe. Deducido de los 424 comprobantes de proveedores de 2026 (el código de la confirmación no se pudo leer):
//
//   - Sin AFIP: el comprobante lo emite el proveedor; DOC_NRODOC es su número tal cual (letra + punto de venta 4 +
//     número 8). Clave interna: codemstr.DOC_CLAV; no usa contadores de numeros.
//   - Cuenta corriente (FC, NC, ND): solo el comprobante; lo cancela después una orden de pago (DOC_HOWPAG/DOC_PAGADO).
//     Contado (FE, CE, DE): además un renglón de caja (concepto 3, 24 o 12) con lo que salió de la caja del día, de la
//     caja mayor y en cheques de terceros (todo en cero si se pagó de otra forma o no se cargó cómo), y las formas de pago
//     como en la orden de pago (for_pago, cheques, chqprop).
//   - Mercadería: renglones en doccuer (precio neto por unidad, en pesos, con su tasa de IVA) y el stock del artículo
//     sube (las notas de crédito lo bajan); los netos de la cabecera salen de los renglones, uno por tasa (dos como mucho).
//     Lleva vencimiento y la cotización del dólar del comprobante.
//   - Gasto: sin renglones; el código de gasto (gastos.DBF) y los netos tipeados. Sin vencimiento ni dólar.
//   - Total = netos + IVA de cada tasa + percepción (sobre los netos) + no gravado. El IVA es neto × tasa, a centavos.

import { CLAVE_DOC, type Paso, type Plan, type Valor } from '../escritor/plan.ts'
import { enCaja, entregado, pasosDePago, type PagoProveedor } from './pagoProveedor.ts'
import { r2, recorte } from './valores.ts'

export const TIPOS_CTA_CTE = ['FC', 'NC', 'ND'] as const
export const TIPOS_CONTADO = ['FE', 'CE', 'DE'] as const
export type TipoCompra = (typeof TIPOS_CTA_CTE)[number] | (typeof TIPOS_CONTADO)[number]

/** El renglón de caja de un comprobante de contado: concepto y si entra o sale. */
const CAJA: Record<(typeof TIPOS_CONTADO)[number], { concepto: number; ingegr: 'I' | 'E' }> = {
  FE: { concepto: 3, ingegr: 'E' }, DE: { concepto: 12, ingegr: 'E' }, CE: { concepto: 24, ingegr: 'I' },
}
const esContado = (t: TipoCompra): t is (typeof TIPOS_CONTADO)[number] => (TIPOS_CONTADO as readonly string[]).includes(t)
const esCredito = (t: TipoCompra) => t === 'NC' || t === 'CE'

/** Un renglón de mercadería. `articulo`: el código compuesto de doccuer (sucursal + Str(código, 6)). */
export type RenglonCompra = { articulo: string; cantidad: number; precio: number; tasa: number }
export type NetoCompra = { tasa: number; neto: number }

export type EntradaCompra = {
  cuenta: string
  nombre: string // PR_NOMBRE: va a la caja y a los cheques
  tipo: TipoCompra
  /** DOC_NRODOC: letra + punto de venta (4) + número (8). */
  numero: string
  /** Fecha del comprobante (DOC_FECEMI); `fechaCaja`, el día en que se carga (DOC_F_CAJA y la caja). */
  fecha: string
  fechaCaja: string
  /** Período de IVA, AAAAMM. */
  periodo: string
  usuario: string
  terminal: { machin: string; maquin: number; sucursal: string }
  /** Mercadería: los renglones (y van `vencimiento` y `dolar`). Gasto: `gasto` y los `netos`. */
  renglones: RenglonCompra[]
  netos: NetoCompra[]
  vencimiento?: string
  dolar?: number
  gasto?: string
  observacion?: string
  noGravado?: number
  /** Percepción sobre los netos: B (ingresos brutos) o I (IVA), con su alícuota en %. */
  percepcion?: { tipo: 'B' | 'I'; porcentaje: number }
  /** Solo contado: con qué se pagó. Si viene, tiene que sumar el total. */
  pagos: PagoProveedor[]
}

/** Los netos de los renglones (cada subtotal a centavos), uno por tasa, en el orden en que aparecen. */
export function netosDeRenglones(renglones: RenglonCompra[]): NetoCompra[] {
  const m = new Map<number, number>()
  for (const r of renglones) m.set(r.tasa, (m.get(r.tasa) ?? 0) + r2(r.cantidad * r.precio))
  return [...m].map(([tasa, neto]) => ({ tasa, neto: r2(neto) }))
}

/** Los importes de la cabecera. */
export function importesCompra(netos: NetoCompra[], noGravado = 0, percepcion?: EntradaCompra['percepcion']) {
  if (netos.length > 2) throw new Error('El comprobante tiene más de dos tasas de IVA')
  const [a = { tasa: 0, neto: 0 }, b = { tasa: 0, neto: 0 }] = netos
  const iva1 = r2(a.neto * a.tasa / 100)
  const iva2 = r2(b.neto * b.tasa / 100)
  const percep = percepcion ? r2((a.neto + b.neto) * percepcion.porcentaje / 100) : 0
  return {
    DOC_NETO_1: a.neto, DOC_IVAINS: iva1, DOC_TASIVA: a.tasa, DOC_NETO_2: b.neto, DOC_IVAIN2: iva2, DOC_TASIV2: b.tasa,
    DOC_P_PERC: percepcion?.porcentaje ?? 0, DOC_PERCEP: percep, DOC_TIPO_P: percepcion?.tipo ?? '', DOC_NOGRAV: noGravado,
    DOC_TOTAL_: r2(a.neto + iva1 + b.neto + iva2 + percep + noGravado),
  }
}

export function planCompra(e: EntradaCompra): Plan {
  const mercaderia = e.renglones.length > 0
  if (mercaderia && e.netos.length) throw new Error('El comprobante tiene renglones y netos: o es de mercadería o es un gasto')
  if (!mercaderia && !e.gasto) throw new Error('Un comprobante sin renglones tiene que tener el código de gasto')
  for (const r of e.renglones) {
    if (!(r.cantidad > 0) || !Number.isInteger(r.cantidad)) throw new Error(`Cantidad inválida en ${r.articulo.trim()}`)
    if (!(r.precio > 0)) throw new Error(`Precio inválido en ${r.articulo.trim()}`)
  }
  for (const n of e.netos) if (!(n.neto >= 0)) throw new Error('Los netos no pueden ser negativos')
  if (!/^[A-Z]\d{1,12}$/.test(e.numero)) throw new Error(`Número de comprobante inválido: ${e.numero}`)
  if (!/^\d{6}$/.test(e.periodo)) throw new Error(`Período inválido: ${e.periodo}`)
  if (e.pagos.length && !esContado(e.tipo)) throw new Error('Solo un comprobante de contado lleva formas de pago')

  const importes = importesCompra(mercaderia ? netosDeRenglones(e.renglones) : e.netos, e.noGravado ?? 0, e.percepcion)
  if (!(importes.DOC_TOTAL_ > 0)) throw new Error('El comprobante no tiene importe')
  if (e.pagos.length && Math.abs(entregado(e.pagos) - importes.DOC_TOTAL_) > 0.005)
    throw new Error(`Las formas de pago suman ${entregado(e.pagos)} y el comprobante ${importes.DOC_TOTAL_}`)

  const clave: Valor = { contador: 'clave', formato: CLAVE_DOC }
  const pasos: Paso[] = [{ tipo: 'contador', nombre: 'clave', tabla: 'codemstr', campo: 'DOC_CLAV' }]
  if (esContado(e.tipo)) pasos.push({ tipo: 'siguiente', nombre: 'caja', tabla: 'caja', campo: 'CAJ_CODIGO', periodo: { fecha: 'CAJ_FECHA_', desde: e.fechaCaja, hasta: e.fechaCaja } })

  pasos.push({
    tipo: 'alta', tabla: 'docum',
    fila: {
      DOC_CLIPRO: 'P', DOC_CUENTA: e.cuenta, DOC_FECEMI: { fecha: e.fecha }, DOC_TIPDOC: e.tipo, DOC_NRODOC: e.numero, ...importes,
      DOC_PERIOD: e.periodo, DOC_CLAVE_: clave, DOC_OBSERV: recorte(e.observacion?.trim() ?? '', 25), DOC_MACHIN: e.terminal.machin, DOC_USUARI: e.usuario,
      DOC_MAQUIN: e.terminal.maquin, DOC_GASTO_: e.gasto ?? '', DOC_F_CAJA: { fecha: e.fechaCaja }, DOC_SUCURS: e.terminal.sucursal,
      ...(mercaderia ? { DOC_FECVTO: { fecha: e.vencimiento ?? null }, DOC_DOLAR_: e.dolar ?? 0 } : {}),
    },
  })
  const signo = esCredito(e.tipo) ? -1 : 1
  for (const r of e.renglones) {
    pasos.push({
      tipo: 'alta', tabla: 'doccuer',
      fila: { DCC_CLAVE_: clave, DCC_ARTICU: r.articulo, DCC_CANTID: r.cantidad, DCC_PRECIO: r.precio, DCC_TASIVA: r.tasa, DCC_MAQUIN: e.terminal.maquin },
    })
    pasos.push({ tipo: 'cambio', tabla: 'articulo', donde: { AR_SUCU: r.articulo.slice(0, 1), AR_CODI: r.articulo.slice(1) }, campos: { AR_CANT: { suma: signo * r.cantidad } } })
  }
  if (esContado(e.tipo)) {
    pasos.push(...pasosDePago(e.pagos, { clave, nombre: e.nombre, fecha: e.fechaCaja, terminal: e.terminal }))
    const caja = enCaja(e.pagos)
    pasos.push({
      tipo: 'alta', tabla: 'caja',
      fila: {
        CAJ_CODIGO: { contador: 'caja' }, CAJ_FECHA_: { fecha: e.fechaCaja }, CAJ_CONCEP: CAJA[e.tipo].concepto, CAJ_IMPORT: caja.pesos, CAJ_INGEGR: CAJA[e.tipo].ingegr,
        CAJ_OBSERV: e.tipo + e.numero, CAJ_COMENT: recorte(e.nombre, 30), CAJ_DOLAR_: caja.mayor, CAJ_CHEQUE: caja.cheques, CAJ_CLAVE_: clave,
      },
    })
  }
  return { accion: `${mercaderia ? 'compra' : 'gasto'} ${e.tipo} ${e.numero}`, pasos }
}
