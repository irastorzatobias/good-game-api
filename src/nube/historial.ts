// Trazabilidad de lo hecho con el local apagado: qué está esperando en la nube y qué se cargó al volver (con quién lo
// hizo, cuándo pasó, cuándo entró y si salió bien). Lo muestra el panel (GET /admin/sin-conexion).

import type { Deps } from '../dominio/deps.ts'
import { ClienteNube, type ConfigNube } from './cliente.ts'
import { carpetaCliente } from './foto.ts'
import { descifrar, type Pendiente } from './pendientes.ts'

export type Descripcion = { tipo: Pendiente['tipo']; accion: string; quien: string }
export type EnEspera = Descripcion & { id: string; hecho: string }

/** Cuándo pasó (la hora del pedido con el local apagado). */
export const fechaDePendiente = (p: Pendiente) => new Date(p.fecha).toISOString()

/** Lo que se hizo, en palabras del local. */
function accion(p: Pendiente): string {
  if (p.tipo === 'sesion') return 'Entró a la app'
  if (p.tipo === 'sesion-admin') return 'Entró al panel'
  const { metodo, path, body } = p
  if (metodo === 'PATCH' && path === '/clientes/me') return 'Cambió su foto o sus avisos'
  if (metodo === 'POST' && path === '/solicitudes') return `Pidió un service: ${String(body.equipo ?? '').trim()}`
  let m = path.match(/^\/ordenes\/(\d+)\/(mensajes|leidos|respuesta)$/)
  if (m && m[2] === 'mensajes') return `Mensaje en la orden ${m[1]}`
  if (m && m[2] === 'leidos') return `Leyó los mensajes de la orden ${m[1]}`
  if (m && m[2] === 'respuesta') return `${body.aprobado === true ? 'Aprobó' : 'Rechazó'} el presupuesto de la orden ${m[1]}`
  m = path.match(/^\/admin\/clientes\/([^/]+)\/clave$/)
  if (m) return `${metodo === 'DELETE' ? 'Quitó la cuenta de' : 'Dio o cambió la clave de'} ${decodeURIComponent(m[1])}`
  return `${metodo} ${path}`
}

/**
 * Quién: el usuario del panel, o el cliente ("CODIGO NOMBRE"). En la nube los clientes van por carpeta (un hash): se
 * busca entre los clientes del sistema.
 */
export function describir(d: Deps, p: Pendiente, clienteDe: (carpeta: string) => string | undefined): Descripcion {
  let quien = 'usuario' in p && p.usuario ? `Panel: ${p.usuario}` : ''
  if (!quien && 'carpeta' in p && p.carpeta) {
    const codigo = clienteDe(p.carpeta)
    const nombre = codigo ? String(d.sistema.cliente(codigo)?.CLI_NOMBRE ?? '').trim() : ''
    quien = codigo ? `${codigo.trim()} ${nombre}`.trim() : 'Cliente que ya no está en el sistema'
  }
  return { tipo: p.tipo, accion: accion(p), quien }
}

/** Carpeta de la nube → código de cliente, para todos los clientes del sistema. */
export function clientesPorCarpeta(d: Deps) {
  const porCarpeta = new Map(d.sistema.buscarClientes('').map((c) => [carpetaCliente(c.CLI_CODIGO as string), c.CLI_CODIGO as string]))
  return (carpeta: string) => porCarpeta.get(carpeta)
}

/** Lo que está esperando en la nube (todavía no lo cargó el local), del más viejo al más nuevo. */
export async function enEspera(d: Deps, cfg: ConfigNube): Promise<EnEspera[]> {
  const lista = await new ClienteNube(cfg).json<{ id: string; dato: string }[]>('_pendientes')
  const clienteDe = clientesPorCarpeta(d)
  return lista.map(({ id, dato }) => {
    const p = descifrar(dato, cfg.clave)
    return { id, hecho: fechaDePendiente(p), ...describir(d, p, clienteDe) }
  })
}

/** GET /admin/sin-conexion — lo que espera en la nube y lo que ya se cargó (lo último primero). */
export async function sinConexion(d: Deps, cfg: ConfigNube | null) {
  let pendientes: EnEspera[] = []
  let errorPendientes: string | null = null
  if (cfg) {
    try {
      pendientes = await enEspera(d, cfg)
    } catch (e) {
      errorPendientes = `No se pudo leer lo que espera en la nube (${(e as Error).message})`
    }
  }
  return { pendientes, errorPendientes, cargados: d.app.historialSinConexion() }
}

