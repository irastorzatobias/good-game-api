// Nota de venta y presupuesto en el sistema desde la API. Los precios salen del sistema igual que en la app (lista del
// cliente, u otra que elige el mostrador, × dólar del día), nunca del pedido.

import { planNotaDeVenta, planPresupuesto, type EntradaNv, type RenglonNv } from '../../acciones/notaDeVenta.ts'
import type { Escritor } from '../../escritor/escritor.ts'
import { CLAVE_DOC, formatear } from '../../escritor/plan.ts'
import { hoy } from '../../fechas.ts'
import { HttpError } from '../../http.ts'
import { cod, type Consultas } from '../../sistema/consultas.ts'
import type { Terminal } from '../../sistema/terminal.ts'
import type { Deps } from '../deps.ts'
import { contexto, ejecutar, USUARIO_SISTEMA } from './comun.ts'

/** Punto de venta de las NV del local: X0004-… (el 0002 es solo de Mariano). */
const PUNTO_DE_VENTA = '0004'
/** Listas de precios del sistema (AR_LIS1…AR_LIS4). */
const LISTAS = 4

export type PedidoNv = {
  cuenta: string
  usuario: string
  observacion?: string
  /** La lista de precios; sin ella, la del cliente. */
  lista?: number
  renglones: ({ articulo: string; cantidad: number } | { texto: string })[]
}

/**
 * Los renglones con los precios del sistema: la lista del cliente (con IVA, en dólares) × el dólar del día, redondeado
 * a pesos. Falla con 4xx si algún artículo no está a la venta o la cantidad no sirve.
 */
function renglonesConPrecio(sistema: Consultas, lista: number, dolar: number, pedidos: PedidoNv['renglones']): RenglonNv[] {
  const venta = new Map(sistema.articulosVenta().map((a) => [a.AR_CODI as string, a]))
  let tasaIva = 21
  return pedidos.map((r) => {
    if ('texto' in r) return { texto: String(r.texto).slice(0, 55), cantidad: 1, precio: 0, tasaIva }
    const a = venta.get(String(r.articulo).trim())
    if (!a) throw new HttpError(409, `El artículo ${r.articulo} no está a la venta`)
    if (!Number.isInteger(r.cantidad) || r.cantidad < 1) throw new HttpError(400, `Cantidad inválida para ${r.articulo}`)
    const base = a[`AR_LIS${lista}`] as number
    if (!(base > 0)) throw new HttpError(409, `${String(a.AR_DESC ?? r.articulo).trim()} no tiene precio en la lista ${lista}`)
    tasaIva = a.AR_IVA_ as number
    return { articulo: cod(a.AR_CODI as string), cantidad: r.cantidad, precio: Math.round(base * dolar), tasaIva }
  })
}

/** Arma la NV con los precios del sistema. Falla con 4xx si el cliente o algún artículo no sirve. */
export function entradaNotaDeVenta(sistema: Consultas, terminal: Terminal, p: PedidoNv): EntradaNv {
  const cliente = sistema.cliente(p.cuenta)
  if (!cliente) throw new HttpError(404, `No existe el cliente ${JSON.stringify(p.cuenta)} en el sistema`)
  if (!p.renglones.length) throw new HttpError(400, 'La nota de venta no tiene renglones')
  const lista = p.lista ?? listaDe(cliente)
  const dolar = sistema.cotizacion().DC_COTIZA as number
  const renglones = renglonesConPrecio(sistema, lista, dolar, p.renglones)
  return {
    cuenta: cliente.CLI_CODIGO as string,
    fecha: hoy(),
    usuario: p.usuario,
    puntoDeVenta: PUNTO_DE_VENTA,
    lista,
    dolar,
    observacion: p.observacion,
    terminal,
    renglones,
  }
}

const registrada = (entrada: EntradaNv, contadores: Record<string, number>) => ({
  clave: formatear(contadores.clave, CLAVE_DOC),
  numero: contadores.numero,
  comprobante: `X${entrada.puntoDeVenta}-${String(contadores.numero).padStart(8, '0')}`,
  cuenta: entrada.cuenta,
  renglones: entrada.renglones.length,
})

/** Escribe la NV en el sistema y devuelve cómo quedó registrada (para probar-escritura, sin pasar por HTTP). */
export async function escribirNotaDeVenta(escritor: Escritor, entrada: EntradaNv) {
  const { contadores } = await escritor.ejecutar(planNotaDeVenta(entrada))
  return registrada(entrada, contadores)
}

const listaDe = (cliente: Record<string, unknown> | undefined) => Number(cliente?.CLI_LISTA) || 1

function pedido(admin: string, body: Record<string, unknown>, observacion: string): PedidoNv {
  const lista = body.lista === undefined || body.lista === null ? undefined : Number(body.lista)
  if (lista !== undefined && !(Number.isInteger(lista) && lista >= 1 && lista <= LISTAS)) throw new HttpError(400, `La lista va de 1 a ${LISTAS}`)
  return {
    lista,
    cuenta: String(body.cuenta ?? ''),
    usuario: USUARIO_SISTEMA,
    observacion: String(body.observacion ?? `${observacion} (${admin})`).slice(0, 25), // DOC_OBSERV es C(25)
    renglones: Array.isArray(body.renglones) ? (body.renglones as PedidoNv['renglones']) : [],
  }
}

/**
 * POST /admin/sistema/notas-venta/previa — body: { cuenta?, lista?, renglones } como la NV, sin grabar nada: los
 * precios que tendría cada renglón y el total. Sin lista, la del cliente (sin cliente, la 1, la de mostrador).
 * `listaCliente`: la que tiene el cliente, para mostrar cuándo se eligió otra.
 */
export function previaVenta(d: Deps, body: Record<string, unknown>) {
  const p = pedido('', body, '')
  const cliente = p.cuenta ? d.sistema.cliente(p.cuenta) : undefined
  if (p.cuenta && !cliente) throw new HttpError(404, `No existe el cliente ${JSON.stringify(p.cuenta)} en el sistema`)
  const listaCliente = listaDe(cliente)
  const lista = p.lista ?? listaCliente
  const dolar = d.sistema.cotizacion().DC_COTIZA as number
  const renglones = renglonesConPrecio(d.sistema, lista, dolar, p.renglones)
  return {
    lista, listaCliente, dolar,
    renglones: renglones.map((r) => ({ precio: r.precio, importe: r.precio * r.cantidad })),
    total: renglones.reduce((s, r) => s + r.precio * r.cantidad, 0),
  }
}

/** POST /admin/sistema/notas-venta — body: { cuenta, lista?, renglones: [{ articulo, cantidad } | { texto }], observacion? } */
export async function notaDeVentaEnSistema(d: Deps, admin: string, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  const entrada = entradaNotaDeVenta(d.sistema, c.e.terminal, pedido(admin, body, 'Desde la API'))
  return registrada(entrada, (await ejecutar(c, () => planNotaDeVenta(entrada))).contadores)
}

/** POST /admin/sistema/presupuestos — mismo body que la NV: precios del sistema, sin tocar caja ni stock. */
export async function presupuestoEnSistema(d: Deps, admin: string, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  const entrada = entradaNotaDeVenta(d.sistema, c.e.terminal, pedido(admin, body, 'Presupuesto API'))
  return registrada(entrada, (await ejecutar(c, () => planPresupuesto(entrada))).contadores)
}
