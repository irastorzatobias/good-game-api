// Alta y modificación de clientes en el sistema. La localidad se pide por código (pueblos) y se copia como la
// escribe el sistema (nombre, provincia, código postal, característica).

import { planAltaCliente, planCambioCliente, type FichaCliente } from '../../acciones/cliente.ts'
import { formatear } from '../../escritor/plan.ts'
import { HttpError } from '../../http.ts'
import type { Deps } from '../deps.ts'
import { contexto, ejecutar, numero, texto, type Contexto } from './comun.ts'

/** La ficha del body: solo los campos que vienen (en una modificación, lo que no viene no cambia y "" lo borra). */
function ficha(c: Contexto, body: Record<string, unknown>): FichaCliente {
  const f: FichaCliente = {}
  for (const k of ['nombre', 'fantasia', 'direccion', 'barrio', 'documento', 'telefono', 'celular', 'email'] as const) {
    // Vacío ("") borra el campo; ausente lo deja como está.
    const v = body[k] === '' ? '' : texto(body, k, true)
    if (v !== undefined) f[k] = v
  }
  if (f.nombre === '') throw new HttpError(400, 'El nombre no puede quedar vacío')
  const tipoIva = numero(body, 'tipoIva', true)
  if (tipoIva !== undefined) f.tipoIva = tipoIva
  const localidad = numero(body, 'localidad', true)
  if (localidad !== undefined) {
    const l = c.leer.localidad(localidad)
    if (!l) throw new HttpError(404, `No existe la localidad ${localidad}`)
    f.localidad = l
  }
  return f
}

const str = (v: unknown) => String(v ?? '').trim()

/** GET /admin/sistema/clientes/:codigo — la ficha del cliente, para editarla. */
export function clienteDelSistema(d: Deps, admin: string, codigo: string) {
  const cl = contexto(d, admin).leer.cliente(codigo)
  if (!cl) throw new HttpError(404, `No existe el cliente ${JSON.stringify(codigo)}`)
  return {
    codigo: cl.CLI_CODIGO, nombre: str(cl.CLI_NOMBRE), fantasia: str(cl.CLI_FANTAS), direccion: str(cl.CLI_DIRECC), barrio: str(cl.CLI_BARRIO),
    // Los clientes viejos tienen el DNI en CLI_DNI_; se muestra igual y, si se cambia, se graba en CLI_CUIT__.
    documento: str(cl.CLI_CUIT__) || str(cl.CLI_DNI_), tipoIva: (cl.CLI_TIPIVA as number) || null,
    telefono: str(cl.CLI_TELEFO), celular: str(cl.CLI_CELULA), email: str(cl.CLI_EMAIL_),
    localidad: cl.CLI_CODLOC ? { codigo: cl.CLI_CODLOC as number, nombre: str(cl.CLI_LOCALI), postal: str(cl.CLI_CPOST) } : null,
  }
}

/**
 * POST /admin/sistema/clientes — body: { nombre, localidad (PB_CODI), tipoIva, fantasia?, direccion?, barrio?, documento?,
 * telefono?, celular?, email? }
 */
export async function altaClienteEnSistema(d: Deps, admin: string, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  const sucursal = c.e.terminal.sucursal
  const f = ficha(c, body)
  const { contadores } = await ejecutar(c, () => planAltaCliente(f, sucursal))
  return { codigo: formatear(contadores.codigo, { base: 10, largo: 6, relleno: ' ', prefijo: sucursal }), nombre: f.nombre?.trim().toUpperCase() }
}

/** PATCH /admin/sistema/clientes/:codigo — mismo body que el alta, todo opcional. */
export async function cambioClienteEnSistema(d: Deps, admin: string, codigo: string, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  const cliente = c.leer.cliente(codigo)
  if (!cliente) throw new HttpError(404, `No existe el cliente ${JSON.stringify(codigo)}`)
  const f = ficha(c, body)
  await ejecutar(c, () => planCambioCliente(String(cliente.CLI_CODIGO), f))
  return { codigo: cliente.CLI_CODIGO, cambiados: Object.keys(f) }
}
