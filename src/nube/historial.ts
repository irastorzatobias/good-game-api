// Lo hecho con el local apagado que todavía espera en la nube, en palabras del local. Lo ya cargado está en la
// actividad (dominio/actividad.ts); el panel muestra las dos cosas juntas (GET /admin/actividad).

import { encontrar, type Ruta } from '../http.ts'
import type { Deps } from '../dominio/deps.ts'
import { ClienteNube, type ConfigNube } from './cliente.ts'
import { carpetaCliente } from './foto.ts'
import { descifrar, type Pendiente } from './pendientes.ts'
import { leerFiltro, nombreCliente, sinReservado } from '../dominio/actividad.ts'
import { momentoSimulado } from '../fechas.ts'
import { HttpError } from '../http.ts'

export type Descripcion = { tipo: Pendiente['tipo']; accion: string; quien: string }
/** Lo que espera, con lo que se mandó (sin claves): el panel lo muestra y, si es una venta, lo vuelve a abrir para editarla. */
export type EnEspera = Descripcion & { id: string; hecho: string; metodo: string; path: string; body: Record<string, unknown> }

/** Cuándo pasó (la hora del pedido con el local apagado). */
export const fechaDePendiente = (p: Pendiente) => new Date(p.fecha).toISOString()

/** Lo que se hizo, en palabras del local: la misma traza de su ruta (sin número, porque todavía no se cargó). */
function accion(p: Pendiente, rutas: Ruta[]): string {
  if (p.tipo === 'sesion') return 'Entró a la app'
  if (p.tipo === 'sesion-admin') return 'Entró al panel'
  const h = encontrar(rutas, p.metodo, p.path)
  const traza = h?.ruta.traza
  if (h && traza) {
    try {
      const a = traza({ cliente: '', admin: p.usuario ?? '', body: p.body, query: new URLSearchParams(), params: h.params })
      if (a) return a
    } catch { /* cae en la forma cruda */ }
  }
  return `${p.metodo} ${p.path}`
}

/**
 * Quién: el usuario del panel, o el cliente ("CODIGO NOMBRE"). En la nube los clientes van por carpeta (un hash): se
 * busca entre los clientes del sistema.
 */
export function describir(d: Deps, rutas: Ruta[], p: Pendiente, clienteDe: (carpeta: string) => string | undefined): Descripcion {
  let quien = 'usuario' in p && p.usuario ? `Panel: ${p.usuario}` : ''
  if (!quien && 'carpeta' in p && p.carpeta) {
    const codigo = clienteDe(p.carpeta)
    quien = codigo ? `App: ${nombreCliente(d, codigo)}` : 'App: cliente que ya no está en el sistema'
  }
  return { tipo: p.tipo, accion: accion(p, rutas), quien }
}

/** Carpeta de la nube → código de cliente, para todos los clientes del sistema. */
export function clientesPorCarpeta(d: Deps) {
  const porCarpeta = new Map(d.sistema.buscarClientes('').map((c) => [carpetaCliente(c.CLI_CODIGO as string), c.CLI_CODIGO as string]))
  return (carpeta: string) => porCarpeta.get(carpeta)
}

/**
 * Lo que está esperando en la nube (todavía no lo cargó el local), del más viejo al más nuevo. Las entradas a la app
 * y al panel no: no cambian nada del sistema.
 */
export async function enEspera(d: Deps, rutas: Ruta[], cfg: ConfigNube): Promise<EnEspera[]> {
  const lista = await new ClienteNube(cfg).json<{ id: string; dato: string }[]>('_pendientes')
  const clienteDe = clientesPorCarpeta(d)
  return lista.flatMap(({ id, dato }) => {
    const p = descifrar(dato, cfg.clave)
    // Quitar algo de la espera no cambia el sistema: no se muestra como en espera (al volver, queda en la actividad).
    return p.tipo === 'pedido' && p.path !== RUTA_QUITAR
      ? [{ id, hecho: fechaDePendiente(p), ...describir(d, rutas, p, clienteDe), metodo: p.metodo, path: p.path, body: sinReservado(p.body) }]
      : []
  })
}

/** GET /admin/actividad — lo que espera en la nube (si hay copia) y lo hecho, con los filtros de la consulta. */
export async function actividad(d: Deps, rutas: Ruta[], cfg: ConfigNube | null, query: URLSearchParams) {
  let pendientes: EnEspera[] = []
  let errorPendientes: string | null = null
  if (cfg) {
    try {
      pendientes = await enEspera(d, rutas, cfg)
    } catch (e) {
      errorPendientes = `No se pudo leer lo que espera en la nube (${(e as Error).message})`
    }
  }
  return { pendientes, errorPendientes, ...d.app.actividad(leerFiltro(query)) }
}


export const RUTA_QUITAR = '/admin/actividad/pendientes/quitar'
const ID_PENDIENTE = /^pend\/\d{15}-[0-9a-f-]{36}$/

/**
 * POST /admin/actividad/pendientes/quitar — body: { id, accion }. Saca de la espera algo que todavía no entró al
 * sistema (para no mandarlo, o para editarlo y mandarlo de nuevo). Si ya entró, 409: hay que anularlo en el sistema.
 * Con el local apagado lo saca el Worker y anota este mismo pedido: al volver, ya no está y queda en la actividad.
 */
export async function quitarPendiente(cfg: ConfigNube | null, body: Record<string, unknown>) {
  const id = String(body.id ?? '')
  if (!ID_PENDIENTE.test(id)) throw new HttpError(400, 'No es algo en espera')
  if (!cfg) throw new HttpError(409, 'Esta instalación no tiene copia en la nube')
  if (momentoSimulado()) return { quitado: true } // lo cargado desde la nube: el Worker ya lo sacó
  const nube = new ClienteNube(cfg)
  const ids = (await nube.json<{ id: string }[]>('_pendientes')).map((x) => x.id)
  if (!ids.includes(id)) throw new HttpError(409, 'Ya entró al sistema: si no correspondía, anulalo desde el panel')
  await nube.pedir('DELETE', id)
  return { quitado: true }
}
