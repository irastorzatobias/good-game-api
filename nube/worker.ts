// Worker de Cloudflare delante de la API del local.
//
// Con el local prendido no hace nada: pasa cada pedido a la API (por el túnel) y devuelve su respuesta. Si el túnel
// no responde (PC apagada, sin internet, API caída), las lecturas y las vistas previas las contesta la réplica, y lo
// demás la última copia, que anota los cambios para el local (sinLocal.ts). Cada respuesta de la copia lleva "X-GG-Respaldo: <fecha de la copia>": la app lo avisa.
//
// /_nube/… es solo para la API del local (clave compartida): subir y borrar piezas de la copia, leer lo anotado
// (_pendientes) y listar todo (_lista).
//
// /fotos y /admin/fotos (las fotos de los artículos) las atiende siempre la nube: ver fotos.ts.

import { getContainer } from '@cloudflare/containers'
import { fotos } from './fotos.ts'
import { CORS, json, sinLocal, soloLee, type Env } from './sinLocal.ts'

export { Replica } from './replica.ts'
// La librería de contenedores lo pide en el entrypoint para arrancarlos.
export { ContainerProxy } from '@cloudflare/containers'

/** Lo que devuelve Cloudflare cuando el túnel o la API no están: el local no contestó. */
const SIN_LOCAL = new Set([502, 504, 530])
const ESPERA_LECTURA_MS = 15_000
// Lo que se espera a la réplica (si estaba dormida, arranca y arma las tablas). Si no llega, contesta la copia y la
// réplica sigue arrancando para los pedidos que vienen.
const ESPERA_REPLICA_MS = 12_000
// Lo que la copia no tiene (el panel, salvo la lista de clientes: artículos, consultas, actividad, vistas previas…) solo lo puede contestar la
// réplica: ahí conviene esperarla más, también mientras arma las tablas (contesta 503), en vez de dar un error.
const ESPERA_SIN_COPIA_MS = 60_000
const REINTENTO_MS = 2_000

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url)
    if (url.pathname.startsWith('/_nube/')) return paraElLocal(req, env, url.pathname.slice('/_nube/'.length))
    const deFotos = await fotos(req, env, url.pathname)
    if (deFotos) return deFotos
    // Se guarda el cuerpo antes de mandarlo: si el local no contesta, lo atiende la copia.
    const cuerpo = req.method === 'GET' || req.method === 'HEAD' ? null : await req.arrayBuffer()
    try {
      const origen = new URL(url.pathname + url.search, env.ORIGEN)
      const res = await fetch(new Request(origen, { method: req.method, headers: req.headers, body: cuerpo }),
        req.method === 'GET' ? { signal: AbortSignal.timeout(ESPERA_LECTURA_MS) } : {})
      if (!SIN_LOCAL.has(res.status)) return res
    } catch {
      // sin respuesta: igual que el local apagado
    }
    if (req.method === 'GET' || soloLee(url.pathname, cuerpoJson(cuerpo))) {
      // Un error de la réplica nunca corta el pedido: lo atiende la copia.
      const r = await deLaReplica(req, cuerpo, env, ctx).catch((e) => (console.error(`Réplica: ${(e as Error).stack ?? e}`), null))
      if (r) return r
    }
    return sinLocal(new Request(req.url, { method: req.method, headers: req.headers, body: cuerpo }), env, url)
  },
}

function cuerpoJson(cuerpo: ArrayBuffer | null): Record<string, unknown> | null {
  try {
    return cuerpo ? JSON.parse(new TextDecoder().decode(cuerpo)) : null
  } catch {
    return null
  }
}

/**
 * Una lectura (o una vista previa) que atiende la réplica, o null si no puede (no arrancó a tiempo, falló o no conoce la sesión: una
 * sesión abierta con el local apagado solo la conoce la copia).
 */
async function deLaReplica(req: Request, cuerpo: ArrayBuffer | null, env: Env, ctx: ExecutionContext): Promise<Response | null> {
  if (!env.REPLICA) return null
  const path = new URL(req.url).pathname
  // Del panel, la copia solo tiene la lista de clientes (y el login): todo lo demás (sistema, consultas, actividad)
  // depende de la réplica.
  const sinCopia = path.startsWith('/admin/') && !path.startsWith('/admin/clientes')
  const limite = Date.now() + (sinCopia ? ESPERA_SIN_COPIA_MS : ESPERA_REPLICA_MS)
  let res: Response | null
  for (;;) {
    const pedido = getContainer(env.REPLICA, 'principal')
      .fetch(new Request(req.url, { method: req.method, headers: req.headers, body: cuerpo }))
      .catch((e) => (console.error(`Réplica: ${(e as Error).message}`), null))
    res = await Promise.race([pedido, new Promise<null>((r) => setTimeout(() => r(null), Math.max(0, limite - Date.now())))])
    // Llegó tarde: nadie la va a leer, se suelta igual (ver soltar).
    if (!res) ctx.waitUntil(pedido.then(soltar))
    // Arrancando o armando las tablas: lo que la copia no tiene, se vuelve a pedir hasta el límite.
    const arrancando = !res || res.status === 503
    if (!sinCopia || !arrancando || Date.now() + REINTENTO_MS >= limite) break
    soltar(res)
    await new Promise((r) => setTimeout(r, REINTENTO_MS))
  }
  if (res && res.status >= 500) {
    const detalle = await res.clone().text().catch((e) => `(sin cuerpo: ${(e as Error).message})`)
    console.error(`Réplica: ${res.status} en ${new URL(req.url).pathname}: ${detalle.slice(0, 300)}`)
  }
  if (!res || res.status >= 500 || res.status === 401) {
    soltar(res)
    return null
  }
  const h = new Headers(res.headers)
  h.set('X-GG-Respaldo', 'replica')
  for (const [k, v] of Object.entries(CORS)) h.set(k, v)
  return new Response(res.body, { status: res.status, headers: h })
}

/**
 * Descarta una respuesta de la réplica que no se va a usar. Hay que cancelar el cuerpo: la librería de contenedores
 * cuenta el pedido como "en curso" hasta que el cuerpo se termina de leer, y con un pedido en curso el contenedor
 * nunca duerme (sleepAfter no corre) y se cobra las 24 h.
 */
function soltar(res: Response | null) {
  res?.body?.cancel().catch(() => undefined)
}

async function paraElLocal(req: Request, env: Env, clave: string) {
  if (!env.CLAVE || req.headers.get('X-Nube-Clave') !== env.CLAVE) return json(401, { error: 'Clave inválida' })
  if (req.method === 'GET' && clave === '_pendientes') {
    const ids = await listar(env, 'pend/')
    const datos = await Promise.all(ids.map(async (id) => ({ id, dato: (await (await env.NUBE.get(id))?.text()) ?? '' })))
    return json(200, datos.filter((p) => p.dato))
  }
  // Diagnóstico: un GET directo a la réplica (despierta el contenedor), con su respuesta tal cual.
  if (req.method === 'GET' && clave.startsWith('_replica/')) {
    if (!env.REPLICA) return json(404, { error: 'Sin réplica' })
    const u = new URL(req.url)
    try {
      const r = await getContainer(env.REPLICA, 'principal').fetch(new Request(new URL('/' + clave.slice('_replica/'.length) + u.search, u.origin), { headers: req.headers }))
      return new Response(r.body, { status: r.status, headers: { 'Content-Type': r.headers.get('Content-Type') ?? 'text/plain', 'X-Replica-Status': String(r.status) } })
    } catch (e) {
      return json(502, { error: (e as Error).stack ?? String(e) })
    }
  }
  if (req.method === 'GET' && clave === '_lista') return json(200, await listar(env, new URL(req.url).searchParams.get('prefijo') ?? undefined))
  // La réplica: el contenedor baja el manifiesto y los bloques (el local, el manifiesto que dejó la vez anterior) y
  // busca las sesiones abiertas con el local apagado.
  if (req.method === 'GET' && /^(rep|ses-off|adm-off)\//.test(clave) && !clave.includes('..')) {
    const o = await env.NUBE.get(clave)
    return o ? new Response(o.body) : json(404, { error: 'No existe' })
  }
  if (!clave || clave.includes('..') || clave.startsWith('_')) return json(400, { error: 'Clave de pieza inválida' })
  if (req.method === 'PUT') {
    await env.NUBE.put(clave, req.body, { httpMetadata: { contentType: req.headers.get('Content-Type') ?? 'application/octet-stream' } })
    return json(200, { ok: true })
  }
  if (req.method === 'DELETE') {
    await env.NUBE.delete(clave)
    return json(200, { ok: true })
  }
  return json(405, { error: 'Método no permitido' })
}

/** Todas las claves (con `prefijo`), en orden. */
async function listar(env: Env, prefijo?: string) {
  const claves: string[] = []
  let cursor: string | undefined
  do {
    const r = await env.NUBE.list({ prefix: prefijo, cursor })
    claves.push(...r.objects.map((o) => o.key))
    cursor = r.truncated ? r.cursor : undefined
  } while (cursor)
  return claves
}
