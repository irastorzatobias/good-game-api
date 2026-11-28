// Orden de pago a un proveedor en el sistema: con qué se paga (efectivo, cheques de terceros en cartera, cheques
// propios o transferencias, vuelto) y qué comprobantes pendientes y saldo a favor cancela.

import { netoCancelado, planPagoProveedor, type AplicacionProveedor, type PagoProveedor } from '../../acciones/pagoProveedor.ts'
import { CLAVE_DOC, formatear } from '../../escritor/plan.ts'
import { hoy } from '../../fechas.ts'
import { HttpError } from '../../http.ts'
import type { Deps } from '../deps.ts'
import { contexto, ejecutar, fecha, lista, numero, texto, type Contexto, USUARIO_SISTEMA } from './comun.ts'
import { aplicar } from './cuentaCorriente.ts'
import { cuentaProveedor } from './lecturas.ts'

export function proveedor(c: Contexto, cuenta: string) {
  const p = c.leer.proveedor(cuenta)
  if (!p) throw new HttpError(404, `No existe el proveedor ${JSON.stringify(cuenta)}`)
  return { fila: p, cuenta: cuentaProveedor(p) }
}

/** Una forma de pago a un proveedor del body, validada contra el sistema (cheques en cartera, bancos). */
export function leerPago(c: Contexto, p: Record<string, unknown>, usados: Set<string>): PagoProveedor {
  const medio = texto(p, 'medio')
  switch (medio) {
    case 'efectivo':
      return { medio, importe: numero(p, 'importe'), mayor: p.mayor === true }
    case 'vuelto':
      return { medio, importe: numero(p, 'importe') }
    case 'chequeTercero': {
      const clave = texto(p, 'cheque')
      const ch = c.leer.chequeEnCartera(clave)
      if (!ch) throw new HttpError(409, `El cheque ${clave} no está en cartera`)
      if (usados.has(clave)) throw new HttpError(400, `El cheque ${clave} está dos veces`)
      usados.add(clave)
      return {
        medio, importe: ch.CH_IMPOR as number, clave: String(ch.CH_CLAVE_), banco: String(ch.CH_BANCO), plaza: String(ch.CH_PLAZA),
        numero: String(ch.CH_NUMER), fecha: String(ch.CH_FECCH), cuitTitular: String(ch.CH_CUITT), titular: String(ch.CH_NOM_T),
      }
    }
    case 'chequePropio': {
      const codigo = texto(p, 'banco')
      const b = c.leer.banco(codigo)
      if (!b) throw new HttpError(404, `No existe el banco ${codigo}`)
      return {
        medio, importe: numero(p, 'importe'), banco: { codigo: String(b.BA_CODIGO), nombre: String(b.BA_NOMBRE), sucursal: String(b.BA_SUCURS) },
        numero: texto(p, 'numero'), fecha: p.fecha === undefined ? hoy() : fecha(p, 'fecha'),
      }
    }
    default:
      throw new HttpError(400, `Medio de pago desconocido: ${medio} (efectivo, chequeTercero, chequePropio, vuelto)`)
  }
}

/** GET /admin/sistema/proveedores — los proveedores con su cuenta en el sistema. */
export function proveedoresDelSistema(d: Deps, admin: string) {
  return contexto(d, admin).leer.proveedores().map((p) => ({ cuenta: p.cuenta, nombre: p.PR_NOMBRE, cuit: p.PR_CUIT__ }))
}

/** GET /admin/sistema/proveedores/:cuenta/pendientes — lo que se le debe al proveedor. */
export function pendientesProveedor(d: Deps, admin: string, cuenta: string) {
  const c = contexto(d, admin)
  return c.leer.pendientes('P', proveedor(c, cuenta).cuenta)
}

/** GET /admin/sistema/cheques-en-cartera — cheques de terceros que se pueden entregar. */
export function chequesEnCartera(d: Deps, admin: string) {
  return contexto(d, admin).leer.chequesEnCartera().map((ch) => ({
    clave: ch.CH_CLAVE_, banco: ch.CH_BANCO, plaza: ch.CH_PLAZA, numero: ch.CH_NUMER, fecha: ch.CH_FECCH, importe: ch.CH_IMPOR,
    cliente: ch.CH_NOMBR, titular: ch.CH_NOM_T, recibo: ch.CH_RECIB,
  }))
}

/**
 * POST /admin/sistema/pagos-proveedores — body: { cuenta, pagos: [...], aplicaciones?: [{ tipo, numero, importe }],
 * saldoAFavor? } Pagos: { medio: "efectivo", importe, mayor? } · { medio: "chequeTercero", cheque (CH_CLAVE_) }
 * · { medio: "chequePropio", banco (BA_CODIGO), numero, importe, fecha? } · { medio: "vuelto", importe }.
 * `saldoAFavor`: cuánto del saldo a favor que ya tenía el local con el proveedor se consume en esta orden.
 */
export async function pagoProveedorEnSistema(d: Deps, admin: string, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  const { fila: p, cuenta } = proveedor(c, texto(body, 'cuenta'))
  // sistema.exe calcula e imprime la retención de ganancias de estos proveedores; la API todavía no.
  if ((p.PR_ALIRETG as number) > 0 && (p.PR_BASRETG as number) > 0)
    throw new HttpError(409, `${p.PR_NOMBRE} tiene retención de ganancias: esta orden de pago se hace desde el sistema`)
  const dia = hoy()
  if (c.leer.cajaCerrada(dia)) throw new HttpError(409, 'La caja de hoy está cerrada')
  const usados = new Set<string>()
  const pagos = lista(body, 'pagos').map((x) => leerPago(c, x, usados))
  const aplicaciones: AplicacionProveedor[] = aplicar(body, c.leer.pendientes('P', cuenta)).map((a) => ({
    tipo: a.pendiente.tipo, numero: a.pendiente.numero, importe: a.importe, comprobante: true, saldado: a.saldado,
    neto: netoCancelado(a.importe, a.pendiente),
  }))
  const af = numero(body, 'saldoAFavor', true)
  if (af !== undefined) {
    if (!(af > 0)) throw new HttpError(400, 'saldoAFavor tiene que ser mayor que cero')
    aplicaciones.push({ tipo: 'AF', numero: 'SALDO A FAVOR', importe: -af, comprobante: false, neto: netoCancelado(-af) })
  }
  const { contadores } = await ejecutar(c, () => planPagoProveedor({
    cuenta, nombre: String(p.PR_NOMBRE), fecha: dia, fechaCaja: dia, usuario: USUARIO_SISTEMA, terminal: c.e.terminal, pagos, aplicaciones,
  }))
  return {
    clave: formatear(contadores.clave, CLAVE_DOC), numero: contadores.numero, cuenta,
    saldados: aplicaciones.filter((a) => a.comprobante && a.saldado).map((a) => `${a.tipo} ${a.numero}`),
  }
}
