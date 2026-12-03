// Movimientos manuales de caja en el sistema (retiros, gastos, ingresos de caja general) y los maestros que usan.

import { planCierreCaja, saldos, totalesAlCierre, type TotalesCaja } from '../../acciones/cierreCaja.ts'
import { planMovimientoCaja } from '../../acciones/movimientoCaja.ts'
import type { Fila } from '../../dbf/tabla.ts'
import { hoy } from '../../fechas.ts'
import { aLaVenta } from '../../sistema/consultas.ts'
import { HttpError } from '../../http.ts'
import type { Deps } from '../deps.ts'
import { contexto, ejecutar, numero, texto, type Contexto, lectura, type Lectura } from './comun.ts'

/**
 * POST /admin/sistema/caja — body: { concepto (COD_NUMERO), importe?, mayor?, observacion, comentario?, gasto? }
 * `importe` es la caja del día y `mayor` la caja mayor (al menos uno). Ingreso o egreso lo define el concepto.
 */
export async function movimientoCajaEnSistema(d: Deps, admin: string, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  const n = numero(body, 'concepto')
  const concepto = c.leer.conceptoCaja(n)
  if (!concepto) throw new HttpError(404, `No existe el concepto de caja ${n}`)
  const ingegr = String(concepto.COD_INGEGR)
  if (ingegr !== 'I' && ingegr !== 'E') throw new HttpError(409, `El concepto ${n} no es de ingreso ni de egreso`)
  const gasto = numero(body, 'gasto', true)
  if (gasto !== undefined && !c.leer.gasto(gasto)) throw new HttpError(404, `No existe el gasto ${gasto}`)
  const dia = hoy()
  if (c.leer.cajaCerrada(dia)) throw new HttpError(409, 'La caja de hoy está cerrada')
  await ejecutar(c, () => planMovimientoCaja({
    fecha: dia, concepto: { numero: n, ingegr }, importe: numero(body, 'importe', true), mayor: numero(body, 'mayor', true),
    observacion: texto(body, 'observacion'), comentario: texto(body, 'comentario', true), gasto,
  }))
  return { fecha: dia, concepto: concepto.COD_DESCRI, ingegr }
}

const TOTALES = ['SC_ENTRADA', 'SC_SALIDA_', 'SC_ENTTAR', 'SC_SALTAR', 'SC_ENTDOL', 'SC_SALDOL', 'SC_ENTCHQ', 'SC_OUTCHQ', 'SC_SALCHQ'] as const
const totalesDe = (f: Fila) => Object.fromEntries(TOTALES.map((k) => [k, f[k] as number])) as TotalesCaja

/** Lo que quedaría al cerrar hoy la caja abierta: desde cuándo está abierta, sus movimientos y los saldos. */
function cierre(c: Lectura) {
  const dia = hoy()
  if (c.leer.cajaCerrada(dia)) throw new HttpError(409, 'La caja de hoy ya está cerrada')
  const { cerrada, abierta } = c.leer.cajas()
  if (!cerrada) throw new HttpError(409, 'No hay un cierre anterior en el sistema')
  const movs = c.leer.movimientosCaja(cerrada.SC_FECHA_H as string, dia)
  const desde = (abierta?.SC_FECHA_D as string) ?? (movs.map((m) => m.CAJ_FECHA_ as string).sort()[0] ?? dia)
  const enCartera = c.leer.chequesEnCartera().reduce((s, ch) => s + (ch.CH_IMPOR as number), 0)
  const totales = totalesAlCierre(totalesDe(cerrada), movs.map((m) => ({
    ingegr: m.CAJ_INGEGR as string, importe: m.CAJ_IMPORT as number, tarjeta: m.CAJ_TARJET as number, dolar: m.CAJ_DOLAR_ as number, cheque: m.CAJ_CHEQUE as number,
  })), enCartera)
  const numero = abierta ? (abierta.SC_NUM_CAJ as number) : (cerrada.SC_NUM_CAJ as number) + 1
  return { dia, desde, numero, nueva: !abierta, movimientos: movs.length, totales, anteriores: saldos(totalesDe(cerrada)) }
}

/** GET /admin/sistema/caja/cierre — cómo quedaría el cierre de hoy (sin grabar). */
export function cierreCajaPrevio(d: Deps, admin: string) {
  const x = cierre(lectura(d, admin))
  return { numero: x.numero, desde: x.desde, hasta: x.dia, movimientos: x.movimientos, saldos: saldos(x.totales), anteriores: x.anteriores }
}

/**
 * POST /admin/sistema/caja/cierre — cierra la caja abierta con fecha de hoy. Después de esto no se puede cargar nada
 * en la caja de hoy (ni desde el sistema ni desde la API): la próxima la abre sistema.exe el día que se use.
 */
export async function cierreCajaEnSistema(d: Deps, admin: string) {
  const c = contexto(d, admin)
  const x = cierre(c)
  await ejecutar(c, () => planCierreCaja({ fecha: x.dia, totales: x.totales, abierta: { desde: x.desde, numero: x.numero, nueva: x.nueva } }))
  return { numero: x.numero, desde: x.desde, hasta: x.dia, saldos: saldos(x.totales) }
}

/** GET /admin/sistema/articulos?q= — artículos de la sucursal por código o descripción (todas las palabras). */
export function articulosDelSistema(d: Deps, admin: string, q: string, codigos?: string[]) {
  const c = lectura(d, admin)
  // Por código exacto (volver a abrir una venta en espera), o la búsqueda de siempre.
  const filas = codigos ? codigos.flatMap((x) => {
    const a = c.leer.articulo(c.sucursal, x)
    return a ? [a] : []
  }) : c.leer.buscarArticulos(c.sucursal, q)
  return filas.map((a) => ({
    codigo: String(a.AR_CODI).trim(), descripcion: a.AR_DESC, stock: a.AR_CANT, iva: a.AR_IVA_, activo: a.AR_ACTIVO === 'S', venta: aLaVenta(a),
  }))
}

/** GET /admin/sistema/maestros — lo que el panel necesita para armar los pedidos: códigos y nombres del sistema. */
export function maestrosDelSistema(d: Deps, admin: string) {
  const l = lectura(d, admin).leer
  return {
    conceptosCaja: l.conceptosCaja().map((x) => ({ numero: x.COD_NUMERO, nombre: x.COD_DESCRI, ingegr: x.COD_INGEGR })),
    gastos: l.gastos().map((x) => ({ codigo: x.GA_CODIGO, nombre: x.GA_NOMBRE })),
    tarjetas: l.tarjetas().map((x) => ({ codigo: x.TAR_CODI, nombre: x.TAR_TIPO })),
    bancos: l.bancos().map((x) => ({ codigo: x.BA_CODIGO, nombre: x.BA_NOMBRE, sucursal: x.BA_SUCURS })),
    localidades: l.localidades().map((x) => ({ codigo: x.PB_CODI, nombre: x.PB_LOCA, postal: x.PB_POST })),
    modelos: l.modelos(),
    rubros: l.rubros().map((x) => ({ codigo: Number(x.RU_CODIGO), nombre: x.RU_DESCRI })),
    subrubros: l.subrubros().map((x) => ({ rubro: Number(x.SUB_RUBRO_), codigo: Number(x.SUB_CODIGO), nombre: x.SUB_DESCRI })),
    subsubrubros: l.subsubrubros().map((x) => ({ rubro: x.RUBR_SSUB, subrubro: x.SUBR_SSUB, codigo: x.CODI_SSUB, nombre: x.DESC_SSUB })),
    tecnicos: l.tecnicos().map((x) => ({ codigo: Number(x.TEC_CODIGO), nombre: x.TEC_NOMBRE })),
    cotizacion: l.ultimaCotizacion()?.DC_COTIZA ?? null,
  }
}
