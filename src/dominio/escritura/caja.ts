// Movimientos manuales de caja en el sistema (retiros, gastos, ingresos de caja general) y los maestros que usan.

import { planMovimientoCaja } from '../../acciones/movimientoCaja.ts'
import { hoy } from '../../fechas.ts'
import { aLaVenta } from '../../sistema/consultas.ts'
import { HttpError } from '../../http.ts'
import type { Deps } from '../deps.ts'
import { contexto, ejecutar, numero, texto } from './comun.ts'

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

/** GET /admin/sistema/articulos?q= — artículos de la sucursal por código o descripción (todas las palabras). */
export function articulosDelSistema(d: Deps, admin: string, q: string) {
  const c = contexto(d, admin)
  return c.leer.buscarArticulos(c.e.terminal.sucursal, q).map((a) => ({
    codigo: String(a.AR_CODI).trim(), descripcion: a.AR_DESC, stock: a.AR_CANT, iva: a.AR_IVA_, activo: a.AR_ACTIVO === 'S', venta: aLaVenta(a),
  }))
}

/** GET /admin/sistema/maestros — lo que el panel necesita para armar los pedidos: códigos y nombres del sistema. */
export function maestrosDelSistema(d: Deps, admin: string) {
  const l = contexto(d, admin).leer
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
