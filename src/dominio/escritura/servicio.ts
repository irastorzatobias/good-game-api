// Servicio técnico en el sistema: ingreso de órdenes de reparación, sus pasos en el taller y los materiales usados.

import { estadosPermitidos, planCambioOrden, planIngresoOrden, planMaterialesOrden, type CambioOrden, type Material } from '../../acciones/ordenReparacion.ts'
import { ahora } from '../../fechas.ts'
import { HttpError } from '../../http.ts'
import { plano } from '../../sistema/consultas.ts'
import type { Deps } from '../deps.ts'
import { contexto, ejecutar, fecha, hora, lista, numero, objeto, texto } from './comun.ts'

/** Estados de una orden en ord_repa, con su nombre. */
export const ESTADOS_ORDEN: Record<string, string> = { DD: 'En depósito', XX: 'En reparación', RR: 'Reparada', EE: 'Entregada', AA: 'Anulada' }
const ABIERTAS = ['DD', 'XX', 'RR']
const MAX_ORDENES = 60

/**
 * GET /admin/sistema/ordenes?q=&estado= — para elegir una orden sin saber el número: las más nuevas primero.
 * `estado`: abiertas (por defecto: en depósito, en reparación o reparadas), todas, o un código (DD, XX, RR, EE, AA).
 * `q`: el número, o palabras del cliente, el equipo, la serie o la falla.
 */
export function buscarOrdenes(d: Deps, admin: string, q: string, estado: string) {
  const c = contexto(d, admin)
  if (estado !== 'abiertas' && estado !== 'todas' && !ESTADOS_ORDEN[estado]) throw new HttpError(400, `Estado desconocido: ${estado}`)
  const filas = c.leer.ordenes(estado === 'todas' ? undefined : estado === 'abiertas' ? ABIERTAS : [estado])
    .sort((a, b) => Number(b.OR_NUMERO_) - Number(a.OR_NUMERO_))
  const texto = q.trim()
  // Un número busca esa orden (y las que empiezan así). Con texto se mira el cliente y el equipo de las 5.000 más nuevas:
  // con todo el historial (46.000) cada búsqueda sería lenta.
  const porNumero = /^\d+$/.test(texto)
  const candidatas = porNumero ? filas.filter((o) => String(o.OR_NUMERO_).trim().startsWith(texto)) : texto ? filas.slice(0, 5000) : filas
  const nombres = c.leer.nombresDeClientes(new Set(candidatas.map((o) => String(o.OR_CLIENTE))))
  const equipos = c.leer.equiposPorNumero(new Set(candidatas.map((o) => String(o.OR_EQUIPO_).trim())))
  const modelos = new Map(c.leer.modelos().map((m) => [m.codigo, m.nombre]))
  const tecnicos = new Map(c.leer.tecnicos().map((t) => [Number(t.TEC_CODIGO), String(t.TEC_NOMBRE)]))
  const palabras = porNumero ? [] : plano(texto).split(/\s+/).filter(Boolean)
  const r = []
  for (const o of candidatas) {
    const eq = equipos.get(String(o.OR_EQUIPO_).trim())
    const fila = {
      numero: String(o.OR_NUMERO_).trim(), fecha: o.OR_FEC_ING, prometida: o.OR_FEC_PRO, estado: String(o.OR_ESTADO_), cliente: String(o.OR_CLIENTE),
      nombre: nombres.get(String(o.OR_CLIENTE)) ?? '', equipo: modelos.get(String(eq?.EQ_PRODUCT ?? '').trim()) ?? '', serie: String(eq?.EQ_SERIE__ ?? ''),
      falla: String(o.OR_FALLA__), tecnico: tecnicos.get(Number(o.OR_TECNICO)) ?? '', presupuesto: o.OR_PRE_TOT,
    }
    if (palabras.length) {
      const t = plano(`${fila.nombre} ${fila.equipo} ${fila.serie} ${fila.falla}`)
      if (!palabras.every((p) => t.includes(p))) continue
    }
    r.push(fila)
    if (r.length >= MAX_ORDENES) break
  }
  return r
}

/** GET /admin/sistema/clientes/:codigo/equipos — los equipos del cliente, para ingresar una orden sobre uno. */
export function equiposCliente(d: Deps, admin: string, codigo: string) {
  const c = contexto(d, admin)
  const cliente = c.leer.cliente(codigo)
  if (!cliente) throw new HttpError(404, `No existe el cliente ${JSON.stringify(codigo)}`)
  const modelos = new Map(c.leer.modelos().map((m) => [m.codigo, m]))
  return c.leer.equiposDe(String(cliente.CLI_CODIGO)).map((e) => ({
    numero: String(e.EQ_NUMERO_).trim(), producto: modelos.get(String(e.EQ_PRODUCT).trim())?.nombre ?? '', serie: e.EQ_SERIE__, color: e.EQ_COLOR__, observacion: e.EQ_OBSERVA,
  }))
}

/**
 * POST /admin/sistema/ordenes — body: { cliente, equipo: { numero } | { producto, serie?, color?, observacion? },
 * falla, fallaMas?: [texto, texto], accesorios?, prometida: AAAA-MM-DD, horaPrometida?: HH:MM, lugar?: "T" | "D" }
 */
export async function ingresoOrdenEnSistema(d: Deps, admin: string, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  const cliente = c.leer.cliente(texto(body, 'cliente'))
  if (!cliente) throw new HttpError(404, `No existe el cliente ${JSON.stringify(body.cliente)}`)
  const codigo = String(cliente.CLI_CODIGO)
  const eq = objeto(body, 'equipo')
  if (!eq) throw new HttpError(400, 'Falta equipo')
  let equipo: Parameters<typeof planIngresoOrden>[0]['equipo']
  const nro = texto(eq, 'numero', true)
  if (nro !== undefined) {
    const e = c.leer.equipo(nro)
    if (!e) throw new HttpError(404, `No existe el equipo ${nro}`)
    if (String(e.EQ_CLIENTE) !== codigo) throw new HttpError(409, `El equipo ${nro} no es del cliente ${codigo}`)
    equipo = { numero: nro }
  } else {
    const producto = texto(eq, 'producto')
    if (!c.leer.modelo(producto)) throw new HttpError(404, `No existe el equipo ${producto} (PRODMARC)`)
    equipo = { producto, serie: texto(eq, 'serie', true), color: texto(eq, 'color', true), observacion: texto(eq, 'observacion', true) }
  }
  const lugar = texto(body, 'lugar', true)
  if (lugar !== undefined && lugar !== 'T' && lugar !== 'D') throw new HttpError(400, 'lugar: "T" (taller) o "D" (domicilio)')
  const mas = Array.isArray(body.fallaMas) ? body.fallaMas.map(String) : []
  const momento = ahora()
  const { contadores } = await ejecutar(c, () => planIngresoOrden({
    cliente: codigo, equipo, falla: texto(body, 'falla'), fallaMas: [mas[0], mas[1]], accesorios: texto(body, 'accesorios', true),
    fecha: momento.slice(0, 10), hora: hora(momento),
    prometida: { fecha: fecha(body, 'prometida'), hora: texto(body, 'horaPrometida', true) ?? '' },
    lugar: lugar as 'T' | 'D' | undefined,
  }))
  return { orden: contadores.orden, equipo: contadores.equipo ?? nro, cliente: codigo }
}

/**
 * POST /admin/sistema/ordenes/:numero/pasos — body según el paso:
 *   { paso: "tomar", tecnico } · { paso: "presupuestar", total, detalle?: [hasta 4 líneas] }
 *   { paso: "terminar", informe: [hasta 3 líneas], manoDeObra? } · { paso: "entregar" } · { paso: "anular" }
 * Fecha y hora son las de ahora. Solo desde el estado que corresponde (no se toma una orden ya entregada).
 */
export async function pasoOrdenEnSistema(d: Deps, admin: string, numero_: string, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  const orden = c.leer.orden(numero_)
  if (!orden) throw new HttpError(404, `No existe la orden ${numero_}`)
  const momento = ahora()
  const cuando = { fecha: momento.slice(0, 10), hora: hora(momento) }
  const paso = texto(body, 'paso')
  let cambio: CambioOrden
  switch (paso) {
    case 'tomar': {
      const tecnico = numero(body, 'tecnico')
      if (!c.leer.tecnico(tecnico)) throw new HttpError(404, `No existe el técnico ${tecnico}`)
      cambio = { paso, tecnico, ...cuando }
      break
    }
    case 'presupuestar':
      cambio = { paso, total: numero(body, 'total'), detalle: Array.isArray(body.detalle) ? body.detalle.map(String) : undefined }
      break
    case 'terminar':
      cambio = { paso, ...cuando, informe: Array.isArray(body.informe) ? body.informe.map(String) : [], manoDeObra: numero(body, 'manoDeObra', true) }
      break
    case 'entregar':
      cambio = { paso, ...cuando }
      break
    case 'anular':
      cambio = { paso }
      break
    default:
      throw new HttpError(400, 'paso: tomar, presupuestar, terminar, entregar o anular')
  }
  const estado = String(orden.OR_ESTADO_)
  if (!estadosPermitidos(cambio.paso).includes(estado)) throw new HttpError(409, `La orden ${numero_} está en ${estado}: no se puede ${paso}`)
  await ejecutar(c, () => planCambioOrden(numero_, cambio))
  return { orden: numero_, paso, estadoAnterior: estado }
}

/**
 * POST /admin/sistema/ordenes/:numero/materiales — body: { materiales: [{ articulo (AR_CODI), cantidad, precio, tecnico? }] }
 * El precio lo pone el técnico (en pesos, con IVA), como en el sistema; la tasa de IVA sale del artículo.
 */
export async function materialesOrdenEnSistema(d: Deps, admin: string, numero_: string, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  const orden = c.leer.orden(numero_)
  if (!orden) throw new HttpError(404, `No existe la orden ${numero_}`)
  if (['EE', 'AA'].includes(String(orden.OR_ESTADO_))) throw new HttpError(409, `La orden ${numero_} ya está cerrada (${orden.OR_ESTADO_})`)
  const sucursal = c.e.terminal.sucursal
  const materiales: Material[] = lista(body, 'materiales').map((m) => {
    const codigo = texto(m, 'articulo').trim()
    const a = c.leer.articulo(sucursal, codigo)
    if (!a) throw new HttpError(404, `No existe el artículo ${codigo}`)
    const tecnico = numero(m, 'tecnico', true)
    if (tecnico !== undefined && !c.leer.tecnico(tecnico)) throw new HttpError(404, `No existe el técnico ${tecnico}`)
    return { articulo: sucursal + codigo.padStart(6), cantidad: numero(m, 'cantidad'), precio: numero(m, 'precio'), tasaIva: a.AR_IVA_ as number, tecnico }
  })
  await ejecutar(c, () => planMaterialesOrden(numero_, materiales))
  return { orden: numero_, materiales: materiales.length }
}
