// Reservas de la app: el cliente aparta artículos y los paga al retirarlos en el local. No se cobra nada ni se escribe
// en el sistema: el local la prepara, la marca lista y, cuando el cliente la retira, hace la venta en el mostrador.
//
// pendiente → lista → retirada, y cancelada desde cualquiera de las abiertas (la cancela el cliente o el local).
// Precio y stock salen del catálogo al reservar, nunca del pedido; lo apartado en otras reservas abiertas no se puede
// volver a reservar.
//
// Sin el local, la reserva queda en la nube (nube/sinLocal.ts) y se confirma al volver con el stock y los precios de
// ese momento: lo que ya no alcanza se ajusta en vez de rechazarse (el cliente no está para reintentar) y la reserva
// dice qué cambió; si no queda nada, nace cancelada con el motivo.
import { HttpError } from '../http.ts'
import { ahora, momentoSimulado, sumarDias, hoy } from '../fechas.ts'
import { ABIERTAS, ESTADOS_RESERVA, type EstadoReserva, type Reserva } from '../app/store.ts'
import type { Deps } from './deps.ts'

const MAX_RENGLONES = 30
/** Abiertas a la vez por cliente: el local aparta mercadería por cada una. */
const MAX_ABIERTAS = 5
const DIAS_EN_EL_PANEL = 90

/** Lo que pasa a cada estado desde el panel; el cliente solo cancela. */
const DESDE: Record<EstadoReserva, readonly EstadoReserva[]> = {
  pendiente: [],
  lista: ['pendiente'],
  retirada: ['pendiente', 'lista'],
  cancelada: ABIERTAS,
}

/** Como la ve el cliente: renglones con su descripción del sistema. */
function vista(d: Deps, r: Reserva) {
  const articulos = d.sistema.articulos()
  return {
    nro: r.nro, creada: r.creada, estado: r.estado, actualizada: r.actualizada, total: r.total, nota: r.nota,
    items: r.items.map((i) => ({ ...i, descripcion: String(articulos.get(i.articulo)?.AR_DESC ?? '').trim() })),
  }
}
/** Como la ve el local: además, de quién es. */
function vistaDelPanel(d: Deps, r: Reserva) {
  const c = d.sistema.cliente(r.cliente)
  return { ...vista(d, r), cliente: r.cliente, nombre: String(c?.CLI_NOMBRE ?? '').trim(), celular: String(c?.CLI_CELULA ?? '').trim() }
}

/** Los renglones pedidos, con el mismo artículo sumado en uno solo. */
function renglones(items: unknown) {
  if (!Array.isArray(items) || !items.length) throw new HttpError(400, 'La reserva está vacía')
  const porArticulo = new Map<string, number>()
  for (const i of items as { AR_CODI?: unknown; cantidad?: unknown }[]) {
    const cantidad = i?.cantidad
    if (typeof i?.AR_CODI !== 'string' || !Number.isInteger(cantidad) || (cantidad as number) < 1) throw new HttpError(400, 'Cantidad inválida')
    porArticulo.set(i.AR_CODI, (porArticulo.get(i.AR_CODI) ?? 0) + (cantidad as number))
  }
  if (porArticulo.size > MAX_RENGLONES) throw new HttpError(400, `Una reserva puede tener hasta ${MAX_RENGLONES} artículos distintos`)
  return porArticulo
}

/**
 * POST /reservas — body: { clave, items: [{ AR_CODI, cantidad }] }. `clave` la genera la app por intento de reserva:
 * si llega de nuevo (reintento tras un corte), devuelve la misma reserva en lugar de hacer otra.
 */
export function reservar(d: Deps, cliente: string, body: Record<string, unknown>) {
  const clave = String(body.clave ?? '')
  if (!/^[\w-]{8,64}$/.test(clave)) throw new HttpError(400, 'Falta la clave de la reserva')
  const ya = d.app.reservaPorClave(clave)
  if (ya) {
    if (ya.cliente !== cliente) throw new HttpError(409, 'Esa clave ya se usó')
    return vista(d, ya)
  }
  const pedido = renglones(body.items)
  const desdeLaEspera = momentoSimulado() !== undefined
  const llenas = d.app.reservas(cliente).filter((r) => ABIERTAS.includes(r.estado)).length >= MAX_ABIERTAS
  const tope = `Ya tenés ${MAX_ABIERTAS} reservas sin retirar. Retirá o cancelá alguna para hacer otra.`
  if (llenas && !desdeLaEspera) throw new HttpError(409, tope)

  const lista = String(d.sistema.cliente(cliente)?.CLI_LISTA || '1')
  const dolar = d.sistema.cotizacion().DC_COTIZA as number
  const venta = new Map(d.sistema.articulosVenta().map((a) => [a.AR_CODI as string, a]))
  const nombres = d.sistema.articulos()
  const apartado = d.app.apartado()
  const notas: string[] = []
  const items = [...pedido].flatMap(([articulo, cantidad]) => {
    const a = venta.get(articulo)
    const descripcion = String((a ?? nombres.get(articulo))?.AR_DESC ?? 'Un artículo').trim()
    const disponible = a ? Math.max(0, (a.AR_CANT as number) - (apartado.get(articulo) ?? 0)) : 0
    if (cantidad > disponible) {
      const motivo = !a ? `${descripcion} ya no está a la venta` : disponible > 0 ? `De ${descripcion} quedan ${disponible} para reservar` : `${descripcion} ya no tiene stock para reservar`
      if (!desdeLaEspera) throw new HttpError(409, motivo)
      notas.push(!a || !disponible ? `${descripcion} ya no tenía stock` : `De ${descripcion} pediste ${cantidad} y quedaban ${disponible}: reservamos ${disponible}`)
      if (!disponible) return []
      cantidad = disponible
    }
    return [{ articulo, cantidad, precio: Math.round((a![`AR_LIS${lista}`] as number) * dolar) }]
  })
  const momento = ahora()
  const cancelada = llenas || !items.length
  const nota = llenas ? tope : notas.length ? notas.join('. ') + '.' : null
  const total = items.reduce((s, i) => s + i.precio * i.cantidad, 0)
  return vista(d, d.app.agregarReserva({
    clave, cliente, creada: momento, estado: cancelada ? 'cancelada' : 'pendiente', actualizada: momento, lista, dolar, total, items, nota,
  }))
}

/** GET /articulos — lo que la app muestra a la venta: el stock sin lo apartado en reservas abiertas. */
export function catalogoParaLaApp(d: Deps) {
  const apartado = d.app.apartado()
  return d.sistema.articulosVenta()
    .map((a) => (apartado.has(a.AR_CODI as string) ? { ...a, AR_CANT: (a.AR_CANT as number) - apartado.get(a.AR_CODI as string)! } : a))
    .filter((a) => (a.AR_CANT as number) > 0)
}

/** GET /reservas — las del cliente, las más nuevas primero. */
export const misReservas = (d: Deps, cliente: string) => d.app.reservas(cliente).map((r) => vista(d, r))

/** POST /reservas/:nro/cancelacion — el cliente cancela una suya mientras siga abierta. */
export function cancelarReserva(d: Deps, cliente: string, nro: number) {
  const r = d.app.reserva(nro)
  if (!r || r.cliente !== cliente) throw new HttpError(404, 'Reserva inexistente')
  if (!ABIERTAS.includes(r.estado)) throw new HttpError(409, r.estado === 'retirada' ? 'Esa reserva ya se retiró' : 'Esa reserva ya estaba cancelada')
  d.app.cambiarEstadoReserva(nro, 'cancelada', ahora())
  return vista(d, d.app.reserva(nro)!)
}

/**
 * GET /admin/reservas?ver=abiertas|todas&q= — las abiertas (todas, por viejas que sean) o todas las de los últimos
 * 90 días; `q` busca por número de reserva, cliente o nombre. Con lo que hay por estado entre las abiertas.
 */
export function reservasDelPanel(d: Deps, query: URLSearchParams) {
  const todas = query.get('ver') === 'todas'
  const q = (query.get('q') ?? '').trim().toUpperCase()
  const lista = d.app.reservasDelLocal(todas ? { desde: sumarDias(hoy(), -DIAS_EN_EL_PANEL) } : { abiertas: true }).map((r) => vistaDelPanel(d, r))
  const abiertas = todas ? d.app.reservasDelLocal({ abiertas: true }) : lista
  return {
    reservas: q ? lista.filter((r) => String(r.nro) === q || r.cliente.includes(q) || r.nombre.toUpperCase().includes(q)) : lista,
    pendientes: abiertas.filter((r) => r.estado === 'pendiente').length,
    listas: abiertas.filter((r) => r.estado === 'lista').length,
  }
}

/** POST /admin/reservas/:nro/estado — body: { estado: 'lista' | 'retirada' | 'cancelada' } */
export function cambiarEstadoReserva(d: Deps, nro: number, estado: unknown) {
  const r = d.app.reserva(nro)
  if (!r) throw new HttpError(404, 'Reserva inexistente')
  if (!ESTADOS_RESERVA.includes(estado as EstadoReserva)) throw new HttpError(400, 'Estado inválido')
  const nuevo = estado as EstadoReserva
  if (!DESDE[nuevo].includes(r.estado)) throw new HttpError(409, `La reserva está ${r.estado}: no puede pasar a ${nuevo}`)
  d.app.cambiarEstadoReserva(nro, nuevo, ahora())
  return vistaDelPanel(d, d.app.reserva(nro)!)
}
