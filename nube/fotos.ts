// Fotos de los artículos: viven solo en la nube (R2, fotos/<código>) y se sirven desde acá, con el local prendido o
// apagado. Nunca pasan por la API del local ni ocupan su PC: el panel las sube acá (ya achicadas) y la app las baja de acá.
//
//   GET    /fotos               → { código: versión } de las que hay (la app arma la URL con ?v=versión)
//   GET    /fotos/<código>      → la imagen (cacheable para siempre: cambiarla cambia la versión)
//   POST   /admin/fotos/<código> → sube o reemplaza (cuerpo: la imagen, webp o jpeg)
//   DELETE /admin/fotos/<código> → la quita

import { CORS, json, usuarioDelPanel, type Env } from './sinLocal.ts'

const PREFIJO = 'fotos/'
const TIPOS = new Set(['image/webp', 'image/jpeg'])
// El panel las manda de ~1000 px; esto solo frena un archivo equivocado.
const MAX_BYTES = 1_500_000
const CORS_FOTOS = { ...CORS, 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS' }

/** null: no es de fotos (sigue al local). */
export async function fotos(req: Request, env: Env, path: string): Promise<Response | null> {
  const ruta = path.match(/^\/(admin\/)?fotos(?:\/([^/]+))?$/)
  if (!ruta) return null
  const [, delPanel, crudo] = ruta
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_FOTOS })
  const codigo = crudo === undefined ? null : codigoValido(crudo)
  if (crudo !== undefined && !codigo) return json(400, { error: 'Código inválido' })

  if (!delPanel) {
    if (req.method !== 'GET') return json(405, { error: 'Método no permitido' })
    return codigo ? imagen(env, codigo) : indice(env)
  }
  if (!codigo) return json(404, { error: 'No existe' })
  // 403 y no 401: el panel cierra la sesión con un 401, y una recién abierta tarda unos segundos en llegar a la nube.
  const token = req.headers.get('Authorization')?.replace(/^Bearer /, '') ?? ''
  if (!(await usuarioDelPanel(env, token))) return json(403, { error: 'No se pudo verificar la sesión: probá de nuevo en unos segundos.' })
  if (req.method === 'POST') return subir(req, env, codigo)
  if (req.method === 'DELETE') {
    await env.NUBE.delete(PREFIJO + codigo)
    return json(200, { ok: true })
  }
  return json(405, { error: 'Método no permitido' })
}

function codigoValido(crudo: string) {
  try {
    const c = decodeURIComponent(crudo).trim()
    return c && c.length <= 30 && !/[/\\]|\.\./.test(c) ? c : null
  } catch {
    return null
  }
}

const version = (o: R2Object) => o.uploaded.getTime().toString(36)

async function indice(env: Env) {
  const lista: Record<string, string> = {}
  let cursor: string | undefined
  do {
    const r = await env.NUBE.list({ prefix: PREFIJO, cursor })
    for (const o of r.objects) lista[o.key.slice(PREFIJO.length)] = version(o)
    cursor = r.truncated ? r.cursor : undefined
  } while (cursor)
  // Un minuto: una foto nueva aparece en la app enseguida, sin listar el bucket en cada visita.
  return json(200, lista, { 'Cache-Control': 'public, max-age=60' })
}

async function imagen(env: Env, codigo: string) {
  const o = await env.NUBE.get(PREFIJO + codigo)
  if (!o) return json(404, { error: 'Sin foto' })
  return new Response(o.body, {
    headers: { ...CORS_FOTOS, 'Content-Type': o.httpMetadata?.contentType ?? 'image/webp', 'Cache-Control': 'public, max-age=31536000, immutable', ETag: o.httpEtag },
  })
}

async function subir(req: Request, env: Env, codigo: string) {
  const tipo = (req.headers.get('Content-Type') ?? '').split(';')[0].trim()
  if (!TIPOS.has(tipo)) return json(415, { error: 'La foto tiene que ser webp o jpeg' })
  const datos = await req.arrayBuffer()
  if (!datos.byteLength || datos.byteLength > MAX_BYTES) return json(413, { error: 'La foto pesa demasiado' })
  const o = await env.NUBE.put(PREFIJO + codigo, datos, { httpMetadata: { contentType: tipo } })
  return json(200, { codigo, version: version(o!) })
}
