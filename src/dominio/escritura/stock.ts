// Stock y cotización: ajustes de stock de un artículo y la cotización del dólar del día.

import { planAjusteStock } from '../../acciones/ajusteStock.ts'
import { planCotizacion } from '../../acciones/cotizacion.ts'
import { ahora, hoy } from '../../fechas.ts'
import { HttpError } from '../../http.ts'
import type { Deps } from '../deps.ts'
import { contexto, ejecutar, hora, numero, texto } from './comun.ts'

/** POST /admin/sistema/ajustes-stock — body: { articulo (AR_CODI), cantidad (con signo), concepto } */
export async function ajusteStockEnSistema(d: Deps, admin: string, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  const sucursal = c.e.terminal.sucursal
  const codigo = texto(body, 'articulo').trim()
  const articulo = c.leer.articulo(sucursal, codigo)
  if (!articulo) throw new HttpError(404, `No existe el artículo ${codigo} en la sucursal ${sucursal}`)
  const compuesto = sucursal + codigo.padStart(6)
  const cantidad = numero(body, 'cantidad')
  const { contadores } = await ejecutar(c, () =>
    planAjusteStock({ articulo: compuesto, cantidad, concepto: texto(body, 'concepto').trim(), fecha: hoy(), sucursal }))
  return { numero: contadores.numero, articulo: codigo, cantidad, stockAnterior: articulo.AR_CANT }
}

/** POST /admin/sistema/cotizaciones — body: { cotizacion } (pesos por dólar). Queda con la fecha y hora de ahora. */
export async function cotizacionEnSistema(d: Deps, admin: string, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  const cotizacion = numero(body, 'cotizacion')
  const momento = ahora()
  await ejecutar(c, () => planCotizacion({ fecha: momento.slice(0, 10), hora: hora(momento), cotizacion }))
  return { fecha: momento.slice(0, 10), hora: hora(momento), cotizacion }
}
