// Artículos en el sistema: la ficha (alta y cambios) y la actualización de precios de varios a la vez. Los precios son
// en dólares; el costo y los márgenes definen las tres listas (acciones/articulo.ts).

import { MARGENES, planActualizarPrecios, planAltaArticulo, planCambioArticulo, precios, type Costos, type FichaArticulo } from '../../acciones/articulo.ts'
import type { Fila } from '../../dbf/tabla.ts'
import { HttpError } from '../../http.ts'
import { aLaVenta, plano } from '../../sistema/consultas.ts'
import type { Deps } from '../deps.ts'
import { contexto, ejecutar, numero, texto, type Contexto, lectura, type Lectura } from './comun.ts'
import { cuentaProveedor } from './lecturas.ts'

const IVAS = [0, 10.5, 21, 27]
/** Más que esto se hace en tandas: cada artículo es un cambio con su bloqueo. */
const MAX_PRECIOS = 300

const num = (v: unknown) => (String(v ?? '').trim() === '' ? null : Number(v))

function ficha(a: Fila) {
  return {
    codigo: String(a.AR_CODI).trim(), descripcion: a.AR_DESC, rubro: num(a.AR_RUBR), subrubro: num(a.AR_SUBR), subsubrubro: num(a.AR_SSUB),
    proveedor: String(a.AR_PROV).trim() ? a.AR_PROV : null, barras: a.AR_PLU_, observacion: a.AR_OBSE, stock: a.AR_CANT,
    costo: a.AR_COST, margenes: [a.AR_GANA, a.AR_GAN1, a.AR_GAN2], iva: a.AR_IVA_, listas: [a.AR_LIS1, a.AR_LIS2, a.AR_LIS3], venta: aLaVenta(a),
  }
}

const costosDe = (a: Fila): Costos => ({ costo: a.AR_COST as number, margenes: [a.AR_GANA as number, a.AR_GAN1 as number, a.AR_GAN2 as number], iva: a.AR_IVA_ as number })

function articulo(c: Lectura, codigo: string) {
  const a = c.leer.articulo(c.sucursal, codigo)
  if (!a) throw new HttpError(404, `No existe el artículo ${codigo}`)
  return a
}

/** La ficha del body validada contra los maestros: solo lo que viene. */
function leerFicha(c: Contexto, b: Record<string, unknown>, actual?: Fila): FichaArticulo {
  const f: FichaArticulo = {}
  if (b.descripcion !== undefined) f.descripcion = texto(b, 'descripcion')
  if (b.rubro !== undefined) f.rubro = numero(b, 'rubro')
  if (b.subrubro !== undefined) f.subrubro = numero(b, 'subrubro')
  if (b.subsubrubro !== undefined) f.subsubrubro = numero(b, 'subsubrubro', true) ?? null
  if (b.proveedor !== undefined) {
    const p = c.leer.proveedor(texto(b, 'proveedor'))
    if (!p) throw new HttpError(404, `No existe el proveedor ${JSON.stringify(b.proveedor)}`)
    f.proveedor = cuentaProveedor(p)
  }
  if (b.barras !== undefined) f.barras = texto(b, 'barras', true) ?? ''
  if (b.observacion !== undefined) f.observacion = texto(b, 'observacion', true) ?? ''
  // El rubro, el subrubro y el sub-subrubro tienen que existir juntos (lo que no viene, queda como está).
  const rubro = f.rubro ?? num(actual?.AR_RUBR)
  const sub = f.subrubro ?? num(actual?.AR_SUBR)
  const subsub = f.subsubrubro !== undefined ? f.subsubrubro : num(actual?.AR_SSUB)
  if (f.rubro !== undefined && !c.leer.rubros().some((r) => num(r.RU_CODIGO) === rubro)) throw new HttpError(404, `No existe el rubro ${rubro}`)
  if ((f.rubro !== undefined || f.subrubro !== undefined) && !c.leer.subrubros().some((r) => num(r.SUB_RUBRO_) === rubro && num(r.SUB_CODIGO) === sub))
    throw new HttpError(404, `No existe el subrubro ${sub} del rubro ${rubro}`)
  if (f.subsubrubro != null && !c.leer.subsubrubros().some((r) => r.RUBR_SSUB === rubro && r.SUBR_SSUB === sub && r.CODI_SSUB === subsub))
    throw new HttpError(404, `No existe el sub-subrubro ${subsub}`)
  return f
}

/** Los costos del body sobre los actuales (o los márgenes del local en un alta). */
function leerCostos(b: Record<string, unknown>, actual?: Costos): Costos | undefined {
  const costo = numero(b, 'costo', true)
  const iva = numero(b, 'iva', true)
  const m = b.margenes
  if (m !== undefined && (!Array.isArray(m) || m.length !== 3 || m.some((x) => typeof x !== 'number')))
    throw new HttpError(400, 'margenes tiene que ser una lista de tres números (listas 1, 2 y 3)')
  if (costo === undefined && iva === undefined && m === undefined) return undefined
  if (iva !== undefined && !IVAS.includes(iva)) throw new HttpError(400, `IVA inválido: ${iva} (${IVAS.join(', ')})`)
  const base = actual ?? { costo: 0, margenes: MARGENES, iva: 21 }
  return { costo: costo ?? base.costo, iva: iva ?? base.iva, margenes: (m as Costos['margenes']) ?? base.margenes }
}

/** De a cuántos devuelve el listado. */
const PAGINA = 100

/**
 * GET /admin/sistema/catalogo?q=&rubro=&subrubro=&estado=&desde= — el listado de artículos de la sucursal, como la grilla
 * de sistema.exe: por descripción, de a PAGINA. `q`: todas las palabras en código, descripción o código interno;
 * `estado`: activos (por defecto) o todos; `stock`: con stock (por defecto) o todos. El precio es la lista 1 con IVA, en dólares.
 */
export function catalogoDelSistema(d: Deps, admin: string, query: URLSearchParams) {
  const c = lectura(d, admin)
  const palabras = plano(query.get('q') ?? '').split(/\s+/).filter(Boolean)
  const filtroNum = (k: string) => (query.get(k) ? Number(query.get(k)) : null)
  const rubro = filtroNum('rubro')
  const subrubro = filtroNum('subrubro')
  const todos = query.get('estado') === 'todos'
  const sinStock = query.get('stock') === 'todos'
  const r = c.leer.articulosDe(c.sucursal, (a) =>
    (todos || a.AR_ACTIVO === 'S') &&
    (sinStock || (a.AR_CANT as number) > 0) &&
    (rubro === null || num(a.AR_RUBR) === rubro) &&
    (subrubro === null || num(a.AR_SUBR) === subrubro) &&
    (!palabras.length || palabras.every((p) => `${a.AR_CODI} ${plano(a.AR_DESC)} ${plano(a.AR_INTERNO)}`.includes(p))))
  r.sort((a, b) => String(a.AR_DESC).localeCompare(String(b.AR_DESC), 'es'))
  const desde = Math.max(0, Number(query.get('desde') ?? 0) || 0)
  return {
    total: r.length,
    articulos: r.slice(desde, desde + PAGINA).map((a) => ({
      codigo: String(a.AR_CODI).trim(), descripcion: String(a.AR_DESC).trim(), rubro: num(a.AR_RUBR), subrubro: num(a.AR_SUBR),
      stock: a.AR_CANT as number, precio: a.AR_LIS1 as number, activo: a.AR_ACTIVO === 'S',
    })),
  }
}

/** GET /admin/sistema/articulos/:codigo — la ficha completa. */
export function articuloDelSistema(d: Deps, admin: string, codigo: string) {
  return ficha(articulo(lectura(d, admin), codigo))
}

/**
 * POST /admin/sistema/articulos — body: { descripcion, rubro, subrubro, subsubrubro?, proveedor? (cuenta), barras?,
 * observacion?, costo (dólares, sin IVA), iva (21 | 10.5 | 0 | 27), margenes? ([30, 40, 20]) }.
 */
export async function altaArticuloEnSistema(d: Deps, admin: string, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  for (const k of ['descripcion', 'rubro', 'subrubro', 'costo', 'iva']) if (body[k] === undefined) throw new HttpError(400, `Falta ${k}`)
  const f = leerFicha(c, body)
  const costos = leerCostos(body)!
  const sucursal = c.sucursal
  const { contadores } = await ejecutar(c, () => planAltaArticulo({ sucursal, ficha: f as Parameters<typeof planAltaArticulo>[0]['ficha'], costos }))
  return { codigo: String(contadores.codigo), ...precios(costos) }
}

/** PATCH /admin/sistema/articulos/:codigo — body: lo que cambia de la ficha y de los costos (como en el alta). */
export async function cambioArticuloEnSistema(d: Deps, admin: string, codigo: string, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  const a = articulo(c, codigo)
  const f = leerFicha(c, body, a)
  const costos = leerCostos(body, costosDe(a))
  await ejecutar(c, () => planCambioArticulo({ sucursal: c.sucursal, codigo: String(a.AR_CODI) }, f, costos))
  return ficha(articulo(c, codigo))
}

/**
 * POST /admin/sistema/precios — body: { porcentaje (sobre el costo: 10 sube un 10%, -5 baja un 5%), proveedor?, rubro?,
 * subrubro?, previa? }. Al menos un filtro; solo artículos con costo. Con `previa`, devuelve lo que cambiaría sin grabar.
 */
export async function actualizarPreciosEnSistema(d: Deps, admin: string, body: Record<string, unknown>) {
  // Se lee como cualquier consulta: la vista previa anda también en la réplica de la nube, con el local apagado.
  const c = lectura(d, admin)
  const porcentaje = numero(body, 'porcentaje')
  if (!porcentaje || porcentaje <= -100) throw new HttpError(400, 'porcentaje tiene que ser distinto de cero y mayor que -100')
  const proveedor = texto(body, 'proveedor', true)
  const rubro = numero(body, 'rubro', true)
  const subrubro = numero(body, 'subrubro', true)
  if (proveedor === undefined && rubro === undefined) throw new HttpError(400, 'Elegí un proveedor o un rubro')
  if (subrubro !== undefined && rubro === undefined) throw new HttpError(400, 'El subrubro va con su rubro')
  let cuenta: string | undefined
  if (proveedor !== undefined) {
    const p = c.leer.proveedor(proveedor)
    if (!p) throw new HttpError(404, `No existe el proveedor ${proveedor}`)
    cuenta = cuentaProveedor(p)
  }
  const sucursal = c.sucursal
  const elegidos = c.leer.articulosDe(sucursal, (a) =>
    (a.AR_COST as number) > 0 && (cuenta === undefined || a.AR_PROV === cuenta) && (rubro === undefined || num(a.AR_RUBR) === rubro) && (subrubro === undefined || num(a.AR_SUBR) === subrubro))
  const cambios = elegidos.map((a) => {
    const actual = costosDe(a)
    return { sucursal, codigo: String(a.AR_CODI), actual, costos: { ...actual, costo: (actual.costo * (100 + porcentaje)) / 100 } }
  })
  const lista = cambios.map((x) => ({ codigo: x.codigo.trim(), descripcion: elegidos.find((a) => a.AR_CODI === x.codigo)?.AR_DESC, antes: precios(x.actual).AR_LIS1, despues: precios(x.costos).AR_LIS1 }))
  if (body.previa === true) return { articulos: lista.length, lista }
  if (!cambios.length) throw new HttpError(409, 'Ningún artículo con costo cumple el filtro')
  if (cambios.length > MAX_PRECIOS) throw new HttpError(409, `Son ${cambios.length} artículos: se actualizan de a ${MAX_PRECIOS} (achicá el filtro con el subrubro)`)
  await ejecutar(contexto(d, admin), () => planActualizarPrecios(cambios))
  return { articulos: lista.length, lista }
}
