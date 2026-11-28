// Anulaciones desde el panel: notas de venta sin facturar ni cobrar y ajustes de stock (ver acciones/anulacion.ts).

import { planAnularAjusteStock, planAnularNotaDeVenta } from '../../acciones/anulacion.ts'
import { hoy, sumarDias } from '../../fechas.ts'
import { HttpError } from '../../http.ts'
import type { Deps } from '../deps.ts'
import { contexto, ejecutar } from './comun.ts'

/** Hasta cuándo atrás se listan (sistema.exe deja anular cualquiera; en el panel, lo reciente). */
const DIAS = 60

/** GET /admin/sistema/notas-venta/anulables — las NV de los últimos días que todavía se pueden anular. */
export function notasDeVentaAnulables(d: Deps, admin: string) {
  const c = contexto(d, admin)
  const nvs = c.leer.notasDeVentaAnulables(sumarDias(hoy(), -DIAS))
  const clientes = c.leer.clientes(new Set(nvs.map((n) => String(n.DOC_CUENTA))))
  return nvs
    .map((n) => ({
      numero: String(n.DOC_NRODOC), fecha: String(n.DOC_FECEMI), cliente: String(n.DOC_CUENTA), nombre: String(clientes.get(String(n.DOC_CUENTA))?.CLI_NOMBRE ?? '').trim(),
      total: n.DOC_TOTAL_ as number, usuario: String(n.DOC_USUARI).trim(),
    }))
    .sort((a, b) => b.numero.localeCompare(a.numero))
}

/** POST /admin/sistema/notas-venta/:numero/anulacion */
export async function anularNotaDeVentaEnSistema(d: Deps, admin: string, numero: string) {
  const c = contexto(d, admin)
  const nv = c.leer.notaDeVenta(numero)
  if (!nv) throw new HttpError(404, `No existe la nota de venta ${numero}`)
  if (nv.DOC_ANULED) throw new HttpError(409, `La nota de venta ${numero} ya está anulada`)
  if (nv.DOC_PAGADO) throw new HttpError(409, `La nota de venta ${numero} ya se facturó o se cobró: no se puede anular`)
  await ejecutar(c, () => planAnularNotaDeVenta(String(nv.DOC_CLAVE_)))
  return { numero: String(nv.DOC_NRODOC), total: nv.DOC_TOTAL_ as number }
}

/** GET /admin/sistema/ajustes-stock — los ajustes de los últimos días, con el artículo. */
export function ajustesStockRecientes(d: Deps, admin: string) {
  const c = contexto(d, admin)
  const sucursal = c.e.terminal.sucursal
  const ajustes = c.leer.ajustesStock(sumarDias(hoy(), -DIAS)).filter((a) => a.AS_SUCURSA === sucursal)
  const codigos = new Set(ajustes.map((a) => String(a.AS_ARTICUL).slice(1).trim()))
  const articulos = new Map(c.leer.articulosDe(sucursal, (a) => codigos.has(String(a.AR_CODI).trim())).map((a) => [String(a.AR_CODI).trim(), a]))
  return ajustes
    .map((a) => {
      const codigo = String(a.AS_ARTICUL).slice(1).trim()
      return {
        numero: String(a.AS_NUMERO_).trim(), fecha: String(a.AS_FECHA__), articulo: codigo, descripcion: String(articulos.get(codigo)?.AR_DESC ?? '').trim(),
        cantidad: a.AS_CANTID_ as number, concepto: String(a.AS_CONCEP_).trim(), anulado: a.AS_ANULED_ === true,
      }
    })
    .sort((a, b) => Number(b.numero) - Number(a.numero))
}

/** POST /admin/sistema/ajustes-stock/:numero/anulacion — devuelve el stock y marca el ajuste anulado. */
export async function anularAjusteStockEnSistema(d: Deps, admin: string, numero: string) {
  const c = contexto(d, admin)
  const a = c.leer.ajusteStock(numero)
  if (!a) throw new HttpError(404, `No existe el ajuste de stock ${numero}`)
  if (a.AS_ANULED_) throw new HttpError(409, `El ajuste de stock ${numero} ya está anulado`)
  const cantidad = a.AS_CANTID_ as number
  // AS_NUMERO_ es Str(n, 8): el escritor lo compara con el largo del campo, así que va con los espacios adelante.
  await ejecutar(c, () => planAnularAjusteStock({ numero: String(a.AS_NUMERO_).trim().padStart(8), articulo: String(a.AS_ARTICUL), cantidad }))
  return { numero: String(a.AS_NUMERO_).trim(), articulo: String(a.AS_ARTICUL).slice(1).trim(), cantidad: -cantidad }
}
