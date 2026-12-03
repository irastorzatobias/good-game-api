// Trazabilidad: todo lo que la app y el panel cambian queda anotado (quién, qué, cuándo, si salió bien y lo que se
// mandó), con el local prendido o apagado. Se anota en un solo lugar, envolviendo las rutas que escriben: ninguna
// acción nueva puede quedar afuera, porque una ruta que escribe sin decir cómo se describe frena el arranque.
// Lo hecho con el local apagado pasa por acá cuando se carga (nube/pendientes.ts), con la hora en que pasó.

import type { Ctx, Ruta } from '../http.ts'
import { momentoSimulado } from '../fechas.ts'
import type { Deps } from './deps.ts'

/** Cómo se cuenta una acción, con lo que devolvió (sin `r` si falló). null: esa vez no cambió nada (una previa). */
export type Traza = (c: Ctx, r?: any) => string | null // eslint-disable-line @typescript-eslint/no-explicit-any

export type Hecho = {
  id: number
  /** Cuándo pasó (con el local apagado, la hora del pedido en la nube). */
  hecho: string
  /** Cuándo entró al sistema; null si fue en el momento (con el local prendido). */
  cargado: string | null
  quien: string
  accion: string
  resultado: 'ok' | 'error'
  detalle: string | null
  datos: string | null
}

// Lo que nunca se guarda de lo que se mandó (claves) y lo que no vale la pena (la foto de perfil).
const RESERVADO = /clave|password|token|foto/i
const MAX_DATOS = 4000

/** Lo que se mandó, sin las claves. */
export const sinReservado = (body: Record<string, unknown>): Record<string, unknown> =>
  JSON.parse(JSON.stringify(body, (k, v) => (k && RESERVADO.test(k) ? '•••' : v)))

function datos(body: Record<string, unknown>) {
  if (!Object.keys(body).length) return null
  const s = JSON.stringify(sinReservado(body))
  return s.length > MAX_DATOS ? s.slice(0, MAX_DATOS) + '…' : s
}

/** "1 20758 IRASTORZA TOBIAS": el código y el nombre del cliente, o solo el código si ya no está. */
export function nombreCliente(d: Deps, codigo: unknown) {
  const c = String(codigo ?? '').trim()
  if (!c) return ''
  const nombre = String(d.sistema.cliente(c)?.CLI_NOMBRE ?? '').trim()
  return `${c} ${nombre}`.trim()
}

function quien(d: Deps, c: Ctx) {
  if (c.admin) return `Panel: ${c.admin}`
  if (c.cliente) return `App: ${nombreCliente(d, c.cliente)}`
  return ''
}

/**
 * Envuelve las rutas: cada una que no es GET anota lo que hizo. Una ruta que escribe tiene que traer su `traza`
 * (o `false` si no cambia nada, como un login): si falta, la API no arranca.
 */
export function conActividad(d: Deps, rutas: Ruta[]): Ruta[] {
  return rutas.map((ruta) => {
    if (ruta.metodo === 'GET') return ruta
    if (ruta.traza === undefined) throw new Error(`La ruta ${ruta.metodo} ${ruta.patron} no dice cómo se anota (traza)`)
    const traza = ruta.traza
    if (traza === false) return ruta
    return {
      ...ruta,
      async manejar(c: Ctx) {
        const anotar = (resultado: 'ok' | 'error', r: unknown, detalle: string | null) => {
          let accion: string | null
          try {
            accion = traza(c, r)
          } catch {
            accion = `${ruta.metodo} ${ruta.patron.source}`
          }
          if (accion === null) return
          const simulado = momentoSimulado()
          const ahora = new Date().toISOString()
          d.app.registrarActividad({
            hecho: simulado ? new Date(simulado).toISOString() : ahora,
            cargado: simulado ? ahora : null,
            quien: quien(d, c), accion, resultado, detalle, datos: datos(c.body),
          })
        }
        try {
          const r = await ruta.manejar(c)
          anotar('ok', r, null)
          return r
        } catch (e) {
          anotar('error', undefined, (e as Error).message)
          // Para quien lo cargó desde la nube: ya quedó anotado, no hay que volver a anotarlo.
          ;(e as { anotado?: boolean }).anotado = true
          throw e
        }
      },
    }
  })
}

export type FiltroActividad = { desde?: string; hasta?: string; q?: string; resultado?: 'ok' | 'error'; origen?: 'local' | 'nube'; inicio: number }

export function leerFiltro(query: URLSearchParams): FiltroActividad {
  const fecha = (k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(query.get(k) ?? '') ? query.get(k)! : undefined)
  const resultado = query.get('resultado')
  const origen = query.get('origen')
  return {
    desde: fecha('desde'), hasta: fecha('hasta'), q: query.get('q')?.trim() || undefined,
    resultado: resultado === 'ok' || resultado === 'error' ? resultado : undefined,
    origen: origen === 'local' || origen === 'nube' ? origen : undefined,
    inicio: Math.max(0, Number(query.get('inicio')) || 0),
  }
}

// ---- Para escribir las trazas (rutas.ts)

/** Las partes que tienen algo, separadas por un espacio: una traza sin resultado (falló) omite el número. */
export const frase = (...partes: unknown[]) => partes.filter((x) => x !== undefined && x !== null && x !== '').join(' ')
/** "$ 12.345,50", o nada si no es un número. */
export const pesos = (n: unknown) =>
  typeof n === 'number' && Number.isFinite(n) ? `$ ${n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : undefined
/** "N° 123" si hay número. */
export const nro = (n: unknown) => (n === undefined || n === null || n === '' ? undefined : `N° ${String(n).trim()}`)
