// Lo común a toda escritura en el sistema desde la API: dónde escribe, cómo se leen los datos del pedido y cómo se
// ejecuta un plan (con los errores traducidos a HTTP).

import { RechazoDelSistema, type Escritor, type Resultado } from '../../escritor/escritor.ts'
import type { Plan } from '../../escritor/plan.ts'
import { HttpError } from '../../http.ts'
import type { Sistema } from '../../sistema/sistema.ts'
import type { Terminal } from '../../sistema/terminal.ts'
import type { Deps } from '../deps.ts'
import { Lecturas } from './lecturas.ts'

/**
 * Dónde y cómo escribe la API: el escritor de esa carpeta, la terminal que figura en los comprobantes y la lectura de
 * esa misma carpeta (lo que se valida antes de escribir sale de donde se escribe).
 */
export type Escritura = { escritor: Escritor; terminal: Terminal; sistema: Sistema }

/**
 * El usuario con el que graba la API (DOC_USUARI, como Sis_User_ en sistema.exe). Por ahora uno solo para todo el panel:
 * en los listados del sistema se distingue lo cargado desde la API.
 */
export const USUARIO_SISTEMA = 'API'

/**
 * Lo que necesita una consulta del panel: las lecturas de la carpeta del sistema y la sucursal. Anda en cualquier
 * instalación, escriba o no (la réplica de la nube, con el local apagado, solo lee).
 */
export type Lectura = { leer: Lecturas; sucursal: string; admin: string }
/** Lo que necesita una operación que graba: además, la escritura (y se lee la carpeta en la que escribe). */
export type Contexto = Lectura & { e: Escritura }

export function lectura(d: Deps, admin: string): Lectura {
  return { leer: new Lecturas(d.lectura.sistema), sucursal: d.lectura.sucursal, admin }
}

export function contexto(d: Deps, admin: string): Contexto {
  if (!d.escritura) throw new HttpError(503, 'Esta instalación no escribe en el sistema (falta "escritura" en config.json)')
  return { ...lectura(d, admin), e: d.escritura }
}

/** Arma el plan (sus validaciones son errores del pedido) y lo ejecuta (un rechazo del sistema es un conflicto). */
export async function ejecutar(c: Contexto, armar: () => Plan): Promise<Resultado> {
  let plan: Plan
  try {
    plan = armar()
  } catch (e) {
    if (e instanceof HttpError) throw e
    throw new HttpError(400, (e as Error).message)
  }
  try {
    return await c.e.escritor.ejecutar(plan)
  } catch (e) {
    if (e instanceof RechazoDelSistema) throw new HttpError(409, e.message)
    throw new HttpError(503, `No se pudo escribir en el sistema: ${(e as Error).message}`)
  }
}

// ---- Lectura del body

type Body = Record<string, unknown>
const falta = (campo: string) => new HttpError(400, `Falta ${campo}`)

export function texto(b: Body, campo: string, opcional?: false): string
export function texto(b: Body, campo: string, opcional: true): string | undefined
export function texto(b: Body, campo: string, opcional = false) {
  const v = b[campo]
  if (v === undefined || v === null || v === '') {
    if (opcional) return undefined
    throw falta(campo)
  }
  if (typeof v !== 'string' && typeof v !== 'number') throw new HttpError(400, `${campo} tiene que ser texto`)
  return String(v)
}

export function numero(b: Body, campo: string, opcional?: false): number
export function numero(b: Body, campo: string, opcional: true): number | undefined
export function numero(b: Body, campo: string, opcional = false) {
  const v = b[campo]
  if (v === undefined || v === null || v === '') {
    if (opcional) return undefined
    throw falta(campo)
  }
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) throw new HttpError(400, `${campo} tiene que ser un número`)
  return n
}

/** Una fecha AAAA-MM-DD válida. */
export function fecha(b: Body, campo: string): string {
  const f = texto(b, campo)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || Number.isNaN(Date.parse(f))) throw new HttpError(400, `${campo}: fecha inválida (AAAA-MM-DD)`)
  return f
}

export function lista(b: Body, campo: string): Body[] {
  const v = b[campo]
  if (v === undefined) return []
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'object' || x === null)) throw new HttpError(400, `${campo} tiene que ser una lista`)
  return v as Body[]
}

export function objeto(b: Body, campo: string): Body | undefined {
  const v = b[campo]
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'object' || Array.isArray(v)) throw new HttpError(400, `${campo} tiene que ser un objeto`)
  return v as Body
}

/** Hora HH:MM de un "ahora" AAAA-MM-DDTHH:MM. */
export const hora = (ahora: string) => ahora.slice(11, 16)
