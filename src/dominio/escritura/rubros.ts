// Rubros y subrubros de los artículos: alta y cambio de nombre (ver acciones/rubro.ts). El panel los lee de los maestros.

import { planAltaRubro, planAltaSubrubro, planCambioRubro, planCambioSubrubro } from '../../acciones/rubro.ts'
import { HttpError } from '../../http.ts'
import type { Deps } from '../deps.ts'
import { contexto, ejecutar, texto, type Contexto } from './comun.ts'

const igual = (a: unknown, b: string) => String(a).trim().toUpperCase() === b.trim().toUpperCase()

function rubro(c: Contexto, n: number) {
  const r = c.leer.rubros().find((x) => Number(x.RU_CODIGO) === n)
  if (!r) throw new HttpError(404, `No existe el rubro ${n}`)
  return r
}
function sinRepetir(existentes: unknown[], nombre: string, que: string) {
  if (existentes.some((x) => igual(x, nombre))) throw new HttpError(409, `Ya hay ${que} ${nombre.trim().toUpperCase()}`)
}

/** POST /admin/sistema/rubros — body: { nombre } */
export async function altaRubroEnSistema(d: Deps, admin: string, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  const nombre = texto(body, 'nombre')
  sinRepetir(c.leer.rubros().map((r) => r.RU_DESCRI), nombre, 'un rubro')
  const { contadores } = await ejecutar(c, () => planAltaRubro(nombre))
  return { codigo: contadores.codigo, nombre: nombre.trim().toUpperCase() }
}

/** PATCH /admin/sistema/rubros/:n — body: { nombre } */
export async function cambioRubroEnSistema(d: Deps, admin: string, n: number, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  const nombre = texto(body, 'nombre')
  rubro(c, n)
  sinRepetir(c.leer.rubros().filter((r) => Number(r.RU_CODIGO) !== n).map((r) => r.RU_DESCRI), nombre, 'un rubro')
  await ejecutar(c, () => planCambioRubro(n, nombre))
  return { codigo: n, nombre: nombre.trim().toUpperCase() }
}

/** POST /admin/sistema/rubros/:n/subrubros — body: { nombre } */
export async function altaSubrubroEnSistema(d: Deps, admin: string, n: number, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  const nombre = texto(body, 'nombre')
  rubro(c, n)
  sinRepetir(c.leer.subrubros().filter((s) => Number(s.SUB_RUBRO_) === n).map((s) => s.SUB_DESCRI), nombre, 'un subrubro')
  const { contadores } = await ejecutar(c, () => planAltaSubrubro(n, nombre))
  return { rubro: n, codigo: contadores.codigo, nombre: nombre.trim().toUpperCase() }
}

/** PATCH /admin/sistema/rubros/:n/subrubros/:m — body: { nombre } */
export async function cambioSubrubroEnSistema(d: Deps, admin: string, n: number, m: number, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  const nombre = texto(body, 'nombre')
  const hermanos = c.leer.subrubros().filter((s) => Number(s.SUB_RUBRO_) === n)
  if (!hermanos.some((s) => Number(s.SUB_CODIGO) === m)) throw new HttpError(404, `No existe el subrubro ${n}-${m}`)
  sinRepetir(hermanos.filter((s) => Number(s.SUB_CODIGO) !== m).map((s) => s.SUB_DESCRI), nombre, 'un subrubro')
  await ejecutar(c, () => planCambioSubrubro(n, m, nombre))
  return { rubro: n, codigo: m, nombre: nombre.trim().toUpperCase() }
}
