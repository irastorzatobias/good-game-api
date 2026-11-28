// Comprobantes de proveedores en el sistema: compras de mercadería (con renglones, suben el stock) y gastos (con su
// código de gasto y los netos tipeados), de cuenta corriente o de contado (acciones/compra.ts).

import { importesCompra, netosDeRenglones, planCompra, TIPOS_CONTADO, TIPOS_CTA_CTE, type EntradaCompra, type NetoCompra, type RenglonCompra, type TipoCompra } from '../../acciones/compra.ts'
import { CLAVE_DOC, formatear } from '../../escritor/plan.ts'
import { hoy } from '../../fechas.ts'
import { HttpError } from '../../http.ts'
import type { Deps } from '../deps.ts'
import { contexto, ejecutar, fecha, lista, numero, objeto, texto, USUARIO_SISTEMA, type Contexto } from './comun.ts'
import { leerPago, proveedor } from './proveedores.ts'

/** La cuenta de "varios": gastos a quien no está cargado como proveedor (el nombre se escribe en cada comprobante). */
export const CUENTA_VARIOS = '9999999'
const TASAS = [0, 2.5, 5, 10.5, 21, 27]
const TIPOS: string[] = [...TIPOS_CTA_CTE, ...TIPOS_CONTADO]

function tasa(v: number, donde: string) {
  if (!TASAS.includes(v)) throw new HttpError(400, `${donde}: tasa de IVA inválida (${TASAS.join(', ')})`)
  return v
}

function renglon(c: Contexto, r: Record<string, unknown>): RenglonCompra {
  const codigo = texto(r, 'articulo')
  const a = c.leer.articulo(c.e.terminal.sucursal, codigo)
  if (!a) throw new HttpError(404, `No existe el artículo ${codigo}`)
  const cantidad = numero(r, 'cantidad')
  if (!Number.isInteger(cantidad) || cantidad < 1) throw new HttpError(400, `Cantidad inválida para ${codigo}`)
  const precio = numero(r, 'precio')
  if (!(precio > 0)) throw new HttpError(400, `Precio inválido para ${codigo}`)
  return { articulo: c.e.terminal.sucursal + String(a.AR_CODI).trim().padStart(6), cantidad, precio, tasa: tasa(numero(r, 'iva', true) ?? (a.AR_IVA_ as number), codigo) }
}

/** "A", 3, 1234 → "A000300001234". */
function nroComprobante(b: Record<string, unknown>) {
  const letra = texto(b, 'letra').toUpperCase()
  if (!/^[A-Z]$/.test(letra)) throw new HttpError(400, 'letra: una letra (A, B, C...)')
  const pv = numero(b, 'puntoVenta')
  const nro = numero(b, 'numero')
  if (!Number.isInteger(pv) || pv < 0 || pv > 9999) throw new HttpError(400, 'puntoVenta: de 0 a 9999')
  if (!Number.isInteger(nro) || nro < 1 || nro > 99999999) throw new HttpError(400, 'numero: de 1 a 99999999')
  return letra + String(pv).padStart(4, '0') + String(nro).padStart(8, '0')
}

/**
 * POST /admin/sistema/compras — body: { cuenta (proveedor; "9999999" = varios, con `nombre`), tipo (FC, NC, ND de
 * cuenta corriente; FE, CE, DE de contado), letra, puntoVenta, numero, fecha (del comprobante), periodo? (AAAAMM, el de
 * la fecha), observacion?, noGravado?, percepcion? { tipo: "B" | "I", porcentaje } } y además:
 *   - mercadería: renglones [{ articulo, cantidad, precio (neto por unidad, en pesos), iva? (la del artículo) }],
 *     vencimiento? (fecha + 15 días), dolar? (la última cotización);
 *   - gasto: gasto (código de gastos), netos [{ tasa, neto }] (hasta dos).
 * De contado: pagos? (como en la orden de pago); si vienen, tienen que sumar el total.
 */
export async function compraEnSistema(d: Deps, admin: string, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  const cuentaPedida = texto(body, 'cuenta')
  const varios = cuentaPedida.trim() === CUENTA_VARIOS
  const prov = varios ? null : proveedor(c, cuentaPedida)
  const cuenta = prov?.cuenta ?? CUENTA_VARIOS
  const nombre = (texto(body, 'nombre', true) ?? String(prov?.fila.PR_NOMBRE ?? '')).trim()
  if (!nombre) throw new HttpError(400, 'Falta el nombre (a quién se le compró)')
  if ((prov?.fila.PR_ALIRETG as number) > 0 && (prov?.fila.PR_BASRETG as number) > 0 && body.pagos !== undefined)
    throw new HttpError(409, `${prov!.fila.PR_NOMBRE} tiene retención de ganancias: el pago se hace desde el sistema`)

  const tipo = texto(body, 'tipo').toUpperCase()
  if (!TIPOS.includes(tipo)) throw new HttpError(400, `tipo: ${TIPOS.join(', ')}`)
  const nro = nroComprobante(body)
  if (c.leer.comprobanteProveedor(cuenta, tipo, nro)) throw new HttpError(409, `Ya está cargada la ${tipo} ${nro} de ${nombre}`)

  const emision = fecha(body, 'fecha')
  const dia = hoy()
  if (emision > dia) throw new HttpError(400, 'La fecha del comprobante no puede ser posterior a hoy')
  const periodo = texto(body, 'periodo', true) ?? emision.slice(0, 7).replace('-', '')
  const contado = (TIPOS_CONTADO as readonly string[]).includes(tipo)
  if (contado && c.leer.cajaCerrada(dia)) throw new HttpError(409, 'La caja de hoy está cerrada')

  const renglones = lista(body, 'renglones').map((r) => renglon(c, r))
  const netos: NetoCompra[] = lista(body, 'netos').map((n, i) => ({ tasa: tasa(numero(n, 'tasa'), `netos[${i}]`), neto: numero(n, 'neto') }))
  let gasto: string | undefined
  if (renglones.length) {
    if (netos.length || body.gasto !== undefined) throw new HttpError(400, 'Una compra de mercadería lleva renglones; un gasto, código de gasto y netos')
  } else {
    if (!netos.length) throw new HttpError(400, 'Faltan los renglones (mercadería) o los netos (gasto)')
    const g = numero(body, 'gasto')
    if (!c.leer.gasto(g)) throw new HttpError(404, `No existe el código de gasto ${g}`)
    gasto = String(g)
  }
  let vencimiento: string | undefined
  if (renglones.length) {
    vencimiento = body.vencimiento !== undefined ? fecha(body, 'vencimiento') : new Date(Date.parse(emision) + 15 * 864e5).toISOString().slice(0, 10)
    if (vencimiento < emision) throw new HttpError(400, 'El vencimiento no puede ser anterior a la fecha')
  }
  const dolar = renglones.length ? (numero(body, 'dolar', true) ?? (c.leer.ultimaCotizacion()?.DC_COTIZA as number) ?? 0) : undefined
  const p = objeto(body, 'percepcion')
  let percepcion: EntradaCompra['percepcion']
  if (p) {
    const t = texto(p, 'tipo').toUpperCase()
    if (t !== 'B' && t !== 'I') throw new HttpError(400, 'percepcion.tipo: B (ingresos brutos) o I (IVA)')
    const porcentaje = numero(p, 'porcentaje')
    if (!(porcentaje > 0 && porcentaje < 100)) throw new HttpError(400, 'percepcion.porcentaje inválido')
    percepcion = { tipo: t, porcentaje }
  }
  const usados = new Set<string>()
  const pagos = lista(body, 'pagos').map((x) => leerPago(c, x, usados))
  if (pagos.length && !contado) throw new HttpError(400, `La ${tipo} es de cuenta corriente: se paga con una orden de pago`)

  const entrada: EntradaCompra = {
    cuenta, nombre, tipo: tipo as TipoCompra, numero: nro, fecha: emision, fechaCaja: dia, periodo, usuario: USUARIO_SISTEMA, terminal: c.e.terminal,
    renglones, netos, vencimiento, dolar, gasto, observacion: texto(body, 'observacion', true), noGravado: numero(body, 'noGravado', true) ?? 0,
    percepcion, pagos,
  }
  const { contadores } = await ejecutar(c, () => planCompra(entrada))
  const { DOC_TOTAL_: total } = importesCompra(renglones.length ? netosDeRenglones(renglones) : netos, entrada.noGravado, percepcion)
  return { clave: formatear(contadores.clave, CLAVE_DOC), comprobante: `${tipo} ${nro}`, total }
}
