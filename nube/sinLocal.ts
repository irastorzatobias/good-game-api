// Lo que contesta el Worker cuando el local no responde: la última copia que subió la API (src/nube/foto.ts) y lo
// que se puede hacer sin el local, que queda anotado ("pend/…", cifrado) para que la API lo cargue al volver
// (src/nube/pendientes.ts). Cada respuesta imita a la de la API, así la app no nota la diferencia; las reglas son
// las mismas que las de src/dominio/ (mismos límites y mensajes).
//
// Sin el local no se canjean puntos: dependen del saldo que solo sabe el local. Las reservas sí: quedan "en espera"
// con el precio y el stock de la copia, y el local las confirma al volver (src/dominio/reservas.ts reservar).

import { carpetaCliente, cifrar, claveDni, sha256, verificador, verificar } from './cripto.ts'

export type Env = { NUBE: R2Bucket; ORIGEN: string; CLAVE: string; REPLICA_URL: string; REPLICA?: DurableObjectNamespace<import('./replica.ts').Replica> }

// Rutas que la app lee sin sesión: misma lista que PUBLICAS en src/nube/foto.ts.
const PUBLICAS = new Set(['/rubros', '/articulos', '/cotizacion', '/tipodocu', '/promo'])
const DEL_CLIENTE = new Set(['/clientes/me', '/avisos', '/cuenta', '/puntos', '/ordenes', '/solicitudes', '/reservas'])
const CLAVE_MINIMA = 6 // src/dominio/admin.ts
const POR_PAGINA = 50
const HUSO_DEL_LOCAL = -3 // Argentina: las fechas de la app van en hora del local, como las pone la API

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Expose-Headers': 'Content-Disposition, X-GG-Respaldo',
}

class Error4xx extends Error {
  status: number
  constructor(status: number, mensaje: string) {
    super(mensaje)
    this.status = status
  }
}

export function json(status: number, datos: unknown, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(datos), { status, headers: { ...CORS, ...extra, 'Content-Type': 'application/json; charset=utf-8' } })
}

const ahoraLocal = () => new Date(Date.now() + HUSO_DEL_LOCAL * 36e5).toISOString().slice(0, 16)
const plano = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
const digitos = (s: unknown) => String(s ?? '').replace(/\D/g, '')

type Paquete = Record<string, any> // ruta de la API → su respuesta (src/nube/foto.ts)
type Acceso = { c: string; v: string; a: boolean }
type FilaPanel = { codigo: string; activo: boolean; cuenta: { creado: string; actualizado: string } | null; t: string; k: string[] } & Record<string, unknown>

class Copia {
  constructor(readonly env: Env) {}
  async leer<T>(clave: string): Promise<T | null> {
    const o = await this.env.NUBE.get(clave)
    return o ? o.json<T>() : null
  }
  guardar(clave: string, datos: unknown) {
    return this.env.NUBE.put(clave, JSON.stringify(datos), { httpMetadata: { contentType: 'application/json; charset=utf-8' } })
  }
  /** Anota lo que el local tiene que cargar al volver, en orden. */
  async anotar(p: Record<string, unknown>) {
    const clave = `pend/${String(Date.now()).padStart(15, '0')}-${crypto.randomUUID()}`
    await this.env.NUBE.put(clave, await cifrar({ ...p, fecha: Date.now() }, this.env.CLAVE))
    return clave
  }
}

export async function sinLocal(req: Request, env: Env, url: URL): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  const copia = new Copia(env)
  const meta = await copia.leer<{ fecha: string }>('meta')
  if (!meta) return json(503, { error: NO_DISPONIBLE })
  const aviso = { 'X-GG-Respaldo': meta.fecha }
  try {
    const r = await atender(req, url.pathname, url.searchParams, copia)
    if (r instanceof Response) {
      for (const [k, v] of Object.entries(aviso)) r.headers.set(k, v)
      return r
    }
    return json(200, r, aviso)
  } catch (e) {
    if (e instanceof Error4xx) return json(e.status, { error: e.message }, aviso)
    throw e
  }
}

/**
 * Los pedidos que no graban aunque no sean GET (las vistas previas, src/rutas.ts): sin el local los contesta la
 * réplica, como una lectura, para que el panel pueda armar la venta o ver qué cambia antes de dejarla en espera.
 * Nunca quedan en espera: si la réplica no contesta, es un error.
 */
export function soloLee(path: string, body: Record<string, unknown> | null) {
  return path === '/admin/sistema/notas-venta/previa' || (path === '/admin/sistema/precios' && body?.previa === true)
}

// El cliente no se entera de que atiende la copia: ve un error genérico, como cualquier falla pasajera. El motivo
// queda en el log del Worker.
const NO_DISPONIBLE = 'No se pudo completar. Probá de nuevo en un rato.'
const apagado = (motivo: string) => (console.log('sin local:', motivo), new Error4xx(503, NO_DISPONIBLE))

async function atender(req: Request, path: string, query: URLSearchParams, copia: Copia): Promise<unknown> {
  const metodo = req.method
  const body = metodo === 'GET' || metodo === 'DELETE' ? {} : ((await req.json().catch(() => ({}))) as Record<string, any>)
  const token = req.headers.get('Authorization')?.replace(/^Bearer /, '') ?? ''

  if (path === '/health') return { ok: true, respaldo: true }
  if (metodo === 'GET' && PUBLICAS.has(path)) {
    const o = await copia.env.NUBE.get('pub' + path)
    if (!o) throw apagado('esto no está en la copia.')
    return new Response(o.body, { headers: { ...CORS, 'Content-Type': o.httpMetadata?.contentType ?? 'application/json', 'Cache-Control': 'no-store' } })
  }
  if (metodo === 'POST' && path === '/auth/login') return loginCliente(copia, body)
  if (metodo === 'POST' && path === '/admin/login') return loginAdmin(copia, body)
  if (path.startsWith('/admin/')) return delPanel(copia, metodo, path, query, body, await adminDe(copia, token))
  return delCliente(copia, metodo, path, body, await carpetaDe(copia, token))
}

// ---- Sesiones: las del local (índice que sube la API) o las abiertas con el local apagado (ses-off/, adm-off/)

async function carpetaDe(copia: Copia, token: string) {
  // Nunca 401: la app cierra la sesión con un 401, y puede ser una sesión posterior a la última copia.
  const sinSesion = apagado('tu sesión es posterior a la última copia. Probá cuando vuelva.')
  if (!token) throw sinSesion
  const h = await sha256(token)
  const carpeta = (await copia.leer<Record<string, string>>('sesiones'))?.[h] ?? (await (await copia.env.NUBE.get('ses-off/' + h))?.text())
  if (!carpeta) throw sinSesion
  return carpeta
}

async function adminDe(copia: Copia, token: string) {
  const usuario = await usuarioDelPanel(copia.env, token)
  if (!usuario) throw apagado('tu sesión del panel es posterior a la última copia. Probá cuando vuelva.')
  return usuario
}

/** El usuario del panel con ese token (sesión del local o abierta sin él), o null. También lo usan las fotos. */
export async function usuarioDelPanel(env: Env, token: string) {
  if (!token) return null
  const h = await sha256(token)
  return (await new Copia(env).leer<Record<string, string>>('sesiones-admin'))?.[h] ?? (await (await env.NUBE.get('adm-off/' + h))?.text()) ?? null
}

/** POST /auth/login — como src/dominio/clientes.ts login, con la versión liviana de la clave. */
async function loginCliente(copia: Copia, body: Record<string, any>) {
  const dni = digitos(body.dni)
  const clave = String(body.clave ?? '')
  const h = await claveDni(dni)
  const cuentas = dni ? ((await copia.leer<Record<string, Acceso[]>>('acc/' + h.slice(0, 2)))?.[h] ?? []) : []
  for (const cuenta of cuentas) {
    if (!(await verificar(cuenta.v, clave))) continue
    const token = crypto.randomUUID()
    await copia.env.NUBE.put('ses-off/' + (await sha256(token)), cuenta.c)
    await copia.anotar({ tipo: 'sesion', token, carpeta: cuenta.c })
    const paquete = await copia.leer<Paquete>(cuenta.c)
    return { token, CLI_CODIGO: paquete?.['/clientes/me']?.CLI_CODIGO ?? null }
  }
  throw new Error4xx(401, 'DNI o clave incorrectos')
}

/** POST /admin/login — como src/dominio/admin.ts loginAdmin. */
async function loginAdmin(copia: Copia, body: Record<string, any>) {
  const usuario = String(body.usuario ?? '').trim().toLowerCase()
  const v = (await copia.leer<Record<string, string>>('admins'))?.[usuario]
  if (!usuario || !v || !(await verificar(v, String(body.clave ?? '')))) throw new Error4xx(401, 'Usuario o clave incorrectos')
  const token = crypto.randomUUID()
  await copia.env.NUBE.put('adm-off/' + (await sha256(token)), usuario)
  await copia.anotar({ tipo: 'sesion-admin', token, usuario })
  return { token, usuario }
}

// ---- Cliente: lecturas desde su paquete y cambios que no dependen del local (src/dominio/servicio.ts, clientes.ts)

async function delCliente(copia: Copia, metodo: string, path: string, body: Record<string, any>, carpeta: string) {
  const paquete = await copia.leer<Paquete>(carpeta)
  if (!paquete) throw apagado('tus datos no están en la copia.')
  const guardarYAnotar = async () => {
    await copia.guardar(carpeta, paquete)
    await copia.anotar({ tipo: 'pedido', metodo, path, body, carpeta })
  }
  const orden = (n: string) => {
    const o = (paquete['/ordenes'] ?? []).find((x: any) => String(x.OR_NUMERO_).trim() === n)
    if (!o) throw new Error4xx(404, 'Orden inexistente')
    return o
  }

  if (metodo === 'GET') {
    if (DEL_CLIENTE.has(path)) {
      if (paquete[path] === undefined) throw apagado('esto no está en la copia.')
      return path === '/reservas' ? paquete[path].map(sinInterno) : paquete[path]
    }
    let m = path.match(/^\/documentos\/([^/]+)$/)
    if (m) {
      const clave = decodeURIComponent(m[1])
      const doc = (paquete['/cuenta']?.documentos ?? []).find((d: any) => d.DOC_CLAVE_ === clave)
      if (!doc) throw new Error4xx(404, 'No está en la copia guardada')
      return doc
    }
    m = path.match(/^\/documentos\/([^/]+)\/pdf$/)
    if (m) {
      const o = await copia.env.NUBE.get(`${carpeta}/pdf/${encodeURIComponent(decodeURIComponent(m[1]))}`)
      if (!o) throw new Error4xx(404, 'El PDF no está en la copia guardada')
      return new Response(o.body, { headers: { ...CORS, 'Content-Type': o.httpMetadata?.contentType ?? 'application/pdf' } })
    }
    m = path.match(/^\/ordenes\/(\d+)$/)
    if (m) return orden(m[1])
    throw apagado('esto no está en la copia.')
  }

  if (metodo === 'PATCH' && path === '/clientes/me') {
    const perfil = paquete['/clientes/me']
    if (!perfil) throw apagado('tus datos no están en la copia.')
    if (body.app && typeof body.app === 'object') {
      perfil.app = {
        foto: typeof body.app.foto === 'string' ? body.app.foto : null,
        notificaciones: body.app.notificaciones !== false,
        avisosServicio: body.app.avisosServicio !== false,
      }
      await guardarYAnotar()
    }
    return perfil
  }

  if (metodo === 'POST' && path === '/solicitudes') {
    const equipo = String(body.equipo ?? '').trim().slice(0, 80)
    const falla = String(body.falla ?? '').trim().slice(0, 240)
    if (!equipo || !falla) throw new Error4xx(400, 'Faltan datos')
    const lista = (paquete['/solicitudes'] ??= [])
    // Id provisorio (empieza con "s", como los del local): al volver, el local le da el suyo.
    const s = { id: 's' + crypto.randomUUID().slice(0, 8), nro: lista.length + 1, fecha: ahoraLocal(), equipo, falla }
    lista.unshift(s)
    await guardarYAnotar()
    return s
  }

  let m = path.match(/^\/ordenes\/(\d+)\/(mensajes|leidos|respuesta)$/)
  if (metodo === 'POST' && m) {
    const o = orden(m[1])
    o.app ??= { mensajes: [], respuesta: null }
    if (m[2] === 'mensajes') {
      const texto = String(body.texto ?? '').trim().slice(0, 500)
      if (!texto) throw new Error4xx(400, 'Mensaje vacío')
      o.app.mensajes.push({ id: 'm' + crypto.randomUUID().slice(0, 8), de: 'cliente', texto, fecha: ahoraLocal() })
    } else if (m[2] === 'leidos') {
      for (const x of o.app.mensajes) if (x.de === 'tecnico') x.leido = true
    } else {
      if (o.OR_ESTADO_ !== 'DD' || !o.OR_PRE_TOT || o.app.respuesta) throw new Error4xx(409, 'La orden no espera respuesta')
      const aprobado = body.aprobado === true
      o.app.respuesta = {
        aprobado, fecha: ahoraLocal(), condiciones: String(body.condiciones ?? ''),
        ...(typeof body.motivo === 'string' ? { motivo: body.motivo } : {}),
        estimada: aprobado && typeof body.estimada === 'string' ? body.estimada : null,
      }
    }
    await guardarYAnotar()
    return o
  }

  if (metodo === 'POST' && path === '/reservas') return reservar(copia, paquete, body, carpeta, path)
  m = path.match(/^\/reservas\/(-?\d+)\/cancelacion$/)
  if (metodo === 'POST' && m) {
    const r = (paquete['/reservas'] ?? []).find((x: ReservaCopia) => String(x.nro) === m![1])
    if (!r) throw new Error4xx(404, 'Reserva inexistente')
    if (r.estado === 'espera') {
      // Todavía no llegó al local: se saca de la espera y listo. Si ya no está, el local la confirmó recién.
      if (!r.pend || !(await copia.env.NUBE.head(r.pend))) throw apagado('esa reserva se está confirmando.')
      await copia.env.NUBE.delete(r.pend)
    } else if (!ABIERTAS.includes(r.estado)) {
      throw new Error4xx(409, r.estado === 'retirada' ? 'Esa reserva ya se retiró' : 'Esa reserva ya estaba cancelada')
    } else {
      await copia.anotar({ tipo: 'pedido', metodo, path, body, carpeta })
    }
    Object.assign(r, { estado: 'cancelada', actualizada: ahoraLocal() })
    await copia.guardar(carpeta, paquete)
    return sinInterno(r)
  }
  if (path === '/canjes') throw apagado('los canjes de puntos se hacen cuando vuelva.')
  throw apagado('esto se puede hacer cuando vuelva.')
}

// ---- Reservas sin el local: mismas reglas que src/dominio/reservas.ts, contra el catálogo de la copia

const ABIERTAS = ['espera', 'pendiente', 'lista']
const MAX_ABIERTAS = 5
const MAX_RENGLONES = 30
// `pend`: la anotación, para sacarla si el cliente la cancela antes de que vuelva el local. Nunca sale al cliente.
type ReservaCopia = { nro: number; clave?: string; pend?: string; estado: string } & Record<string, unknown>
const sinInterno = ({ clave: _c, pend: _p, ...r }: ReservaCopia) => r

/** POST /reservas — queda "en espera" con un número provisorio (negativo); el local le da el suyo al confirmarla. */
async function reservar(copia: Copia, paquete: Paquete, body: Record<string, any>, carpeta: string, path: string) {
  const clave = String(body.clave ?? '')
  if (!/^[\w-]{8,64}$/.test(clave)) throw new Error4xx(400, 'Falta la clave de la reserva')
  const reservas: ReservaCopia[] = (paquete['/reservas'] ??= [])
  const ya = reservas.find((r) => r.clave === clave)
  if (ya) return sinInterno(ya)
  const pedidos: { AR_CODI?: unknown; cantidad?: unknown }[] = Array.isArray(body.items) ? body.items : []
  if (!pedidos.length) throw new Error4xx(400, 'La reserva está vacía')
  const pedido = new Map<string, number>()
  for (const i of pedidos) {
    if (typeof i?.AR_CODI !== 'string' || !Number.isInteger(i.cantidad) || (i.cantidad as number) < 1) throw new Error4xx(400, 'Cantidad inválida')
    pedido.set(i.AR_CODI, (pedido.get(i.AR_CODI) ?? 0) + (i.cantidad as number))
  }
  if (pedido.size > MAX_RENGLONES) throw new Error4xx(400, `Hasta ${MAX_RENGLONES} productos por reserva`)
  if (reservas.filter((r) => ABIERTAS.includes(r.estado)).length >= MAX_ABIERTAS)
    throw new Error4xx(409, `Ya tenés ${MAX_ABIERTAS} reservas sin retirar. Retirá o cancelá alguna para hacer otra.`)

  const [articulos, cotizacion] = await Promise.all([copia.leer<any[]>('pub/articulos'), copia.leer<{ DC_COTIZA: number }>('pub/cotizacion')])
  if (!articulos || !cotizacion) throw apagado('el catálogo no está en la copia.')
  const porCodigo = new Map(articulos.map((a) => [String(a.AR_CODI), a]))
  // Lo que ya está en espera en otras reservas de este cliente tampoco se puede volver a apartar.
  const enEspera = new Map<string, number>()
  for (const r of reservas) if (r.estado === 'espera') for (const i of r.items as { articulo: string; cantidad: number }[]) enEspera.set(i.articulo, (enEspera.get(i.articulo) ?? 0) + i.cantidad)
  const lista = String(paquete['/clientes/me']?.CLI_LISTA || '1')
  const items = [...pedido].map(([articulo, cantidad]) => {
    const a = porCodigo.get(articulo)
    const descripcion = String(a?.AR_DESC ?? 'Un artículo').trim()
    if (!a) throw new Error4xx(409, `${descripcion} ya no está a la venta`)
    const disponible = Number(a.AR_CANT) - (enEspera.get(articulo) ?? 0)
    if (cantidad > disponible) throw new Error4xx(409, disponible > 0 ? `De ${descripcion} quedan ${disponible} para reservar` : `${descripcion} ya no tiene stock para reservar`)
    return { articulo, cantidad, precio: Math.round(Number(a[`AR_LIS${lista}`]) * cotizacion.DC_COTIZA), descripcion }
  })
  const pend = await copia.anotar({ tipo: 'pedido', metodo: 'POST', path, body, carpeta })
  const momento = ahoraLocal()
  const r: ReservaCopia = {
    nro: -Date.now(), clave, pend, creada: momento, estado: 'espera', actualizada: momento, nota: null,
    total: items.reduce((s, i) => s + i.precio * i.cantidad, 0), items,
  }
  reservas.unshift(r)
  await copia.guardar(carpeta, paquete)
  return sinInterno(r)
}

// ---- Panel del local: buscar clientes, dar, cambiar o quitar cuentas (src/dominio/admin.ts) y dejar en espera lo
// que graba en el sistema

async function delPanel(copia: Copia, metodo: string, path: string, query: URLSearchParams, body: Record<string, any>, usuario: string) {
  const panel = await copia.leer<{ conCuenta: number; clientes: FilaPanel[] }>('admin/clientes')
  if (!panel) throw apagado('la lista de clientes no está en la copia.')
  const sinBusqueda = ({ t, k, ...fila }: FilaPanel) => fila

  if (metodo === 'GET' && path === '/admin/clientes') {
    const q = (query.get('q') ?? '').trim()
    const filtro = query.get('filtro') ?? 'todos'
    const num = digitos(q)
    let r = panel.clientes
    if (q && num && num.length === q.replace(/[\s.-]/g, '').length) {
      const codigo = '1' + num.padStart(6) // cod() de src/sistema/consultas.ts
      r = r.filter((c) => c.codigo === codigo || c.k.includes(num))
    } else if (q) {
      const palabras = plano(q).split(/\s+/).filter(Boolean)
      r = r.filter((c) => palabras.every((p) => c.t.includes(p)))
    }
    if (filtro === 'con') r = r.filter((c) => c.cuenta)
    if (filtro === 'sin') r = r.filter((c) => !c.cuenta)
    const inicio = Math.max(0, Math.floor(Number(query.get('desde') ?? 0)) || 0)
    return { total: r.length, clientes: r.slice(inicio, inicio + POR_PAGINA).map(sinBusqueda), conCuenta: panel.conCuenta }
  }

  const m = path.match(/^\/admin\/clientes\/([^/]+)\/clave$/)
  if (m && (metodo === 'POST' || metodo === 'DELETE')) {
    const fila = panel.clientes.find((c) => c.codigo === decodeURIComponent(m[1]))
    if (!fila) throw new Error4xx(404, 'Ese cliente no está en el sistema')
    let v: string | null = null
    if (metodo === 'POST') {
      const clave = String(body.clave ?? '')
      if (clave.length < CLAVE_MINIMA) throw new Error4xx(400, `La clave tiene que tener al menos ${CLAVE_MINIMA} caracteres`)
      v = await verificador(clave)
    }
    // Los accesos de sus números: con la cuenta nueva ya puede entrar, con el local todavía apagado.
    const carpeta = await carpetaCliente(fila.codigo)
    for (const dni of fila.k) {
      const h = await claveDni(dni)
      const grupo = (await copia.leer<Record<string, Acceso[]>>('acc/' + h.slice(0, 2))) ?? {}
      const resto = (grupo[h] ?? []).filter((a) => a.c !== carpeta)
      grupo[h] = v ? [...resto, { c: carpeta, v, a: fila.activo }].sort((x, y) => Number(y.a) - Number(x.a)) : resto
      await copia.guardar('acc/' + h.slice(0, 2), grupo)
    }
    const habia = fila.cuenta
    const ahora = ahoraLocal()
    fila.cuenta = v ? { creado: habia?.creado ?? ahora, actualizado: ahora } : null
    panel.conCuenta += (fila.cuenta ? 1 : 0) - (habia ? 1 : 0)
    await copia.guardar('admin/clientes', panel)
    await copia.anotar({ tipo: 'pedido', metodo, path, body, usuario })
    return metodo === 'POST' ? { cuenta: fila.cuenta, nueva: !habia } : { cuenta: null }
  }
  // Sacar de la espera algo que todavía no se mandó (src/nube/historial.ts quitarPendiente). Se anota este pedido: al
  // volver, el local lo pasa a la actividad.
  if (metodo === 'POST' && path === '/admin/actividad/pendientes/quitar') {
    const id = String(body.id ?? '')
    if (!/^pend\/\d{15}-[0-9a-f-]{36}$/.test(id)) throw new Error4xx(400, 'No es algo en espera')
    if (!(await copia.env.NUBE.head(id))) throw new Error4xx(409, 'Ya entró al sistema: si no correspondía, anulalo desde el panel')
    await copia.env.NUBE.delete(id)
    await copia.anotar({ tipo: 'pedido', metodo, path, body, usuario })
    return { quitado: true }
  }

  // Lo que graba en el sistema (ventas, cobros, órdenes, compras…) queda en espera: al volver, la API lo carga con la
  // hora en que se hizo (src/nube/pendientes.ts) y queda en Actividad; si ya no corresponde, ahí queda el error.
  if (metodo !== 'GET' && path.startsWith('/admin/sistema/')) {
    if (soloLee(path, body)) throw apagado('la vista previa necesita la réplica.')
    await copia.anotar({ tipo: 'pedido', metodo, path, body, usuario })
    return json(202, { pendiente: true })
  }
  throw apagado('esto se puede hacer cuando vuelva.')
}
