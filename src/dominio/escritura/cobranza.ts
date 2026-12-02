// Recibo de cobranza de un cliente en el sistema: lo que paga (efectivo, cheques, tarjetas, retenciones) y a qué
// comprobantes pendientes se aplica.

import { planRecibo, type Pago, type Retencion } from '../../acciones/recibo.ts'
import { CLAVE_DOC, formatear } from '../../escritor/plan.ts'
import { hoy } from '../../fechas.ts'
import { HttpError } from '../../http.ts'
import type { Deps } from '../deps.ts'
import { contexto, ejecutar, fecha, lista, numero, texto, type Contexto, USUARIO_SISTEMA, lectura } from './comun.ts'
import { aplicar } from './cuentaCorriente.ts'

function pago(c: Contexto, p: Record<string, unknown>): Pago {
  const importe = numero(p, 'importe')
  const medio = texto(p, 'medio')
  switch (medio) {
    case 'efectivo':
      return { medio, importe }
    case 'cheque':
      return {
        medio, importe, banco: texto(p, 'banco'), plaza: texto(p, 'plaza', true) ?? '', numero: texto(p, 'numero'), fecha: fecha(p, 'fecha'),
        cuitTitular: texto(p, 'cuitTitular', true), titular: texto(p, 'titular', true),
      }
    case 'tarjeta': {
      const codigo = numero(p, 'tarjeta')
      const t = c.leer.tarjeta(codigo)
      if (!t) throw new HttpError(404, `No existe la tarjeta ${codigo}`)
      return {
        medio, importe, tarjeta: { codigo, nombre: String(t.TAR_TIPO) }, cupon: texto(p, 'cupon'), cuotas: numero(p, 'cuotas', true),
        documento: texto(p, 'documento', true), titular: texto(p, 'titular', true),
      }
    }
    case 'retencion': {
      const tipo = texto(p, 'tipo') as Retencion
      if (!['G', 'I', 'O', 'U'].includes(tipo)) throw new HttpError(400, 'Retención: G (ganancias), I (IVA), O (ingresos brutos) o U (SUSS)')
      return { medio, importe, tipo, numero: texto(p, 'numero') }
    }
    default:
      throw new HttpError(400, `Medio de pago desconocido: ${medio} (efectivo, cheque, tarjeta, retencion)`)
  }
}

/** GET /admin/sistema/clientes/:codigo/pendientes — lo que el cliente tiene para cobrar. */
export function pendientesCliente(d: Deps, admin: string, codigo: string) {
  const c = lectura(d, admin)
  const cliente = c.leer.cliente(codigo)
  if (!cliente) throw new HttpError(404, `No existe el cliente ${JSON.stringify(codigo)}`)
  return c.leer.pendientes('C', String(cliente.CLI_CODIGO))
}

/**
 * POST /admin/sistema/recibos — body: { cuenta, pagos: [...], aplicaciones?: [{ tipo, numero, importe }] }
 * Pagos: { medio: "efectivo", importe } · { medio: "cheque", importe, banco, plaza?, numero, fecha, cuitTitular?, titular? }
 * · { medio: "tarjeta", importe, tarjeta (TAR_CODI), cupon, cuotas?, documento?, titular? }
 * · { medio: "retencion", importe, tipo: G|I|O|U, numero }. Lo cobrado de más queda a cuenta, como en el sistema.
 */
export async function reciboEnSistema(d: Deps, admin: string, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  const cliente = c.leer.cliente(texto(body, 'cuenta'))
  if (!cliente) throw new HttpError(404, `No existe el cliente ${JSON.stringify(body.cuenta)}`)
  const cuenta = String(cliente.CLI_CODIGO)
  const dia = hoy()
  if (c.leer.cajaCerrada(dia)) throw new HttpError(409, 'La caja de hoy está cerrada')
  const pagos = lista(body, 'pagos').map((p) => pago(c, p))
  const aplicadas = aplicar(body, c.leer.pendientes('C', cuenta))
  const { contadores } = await ejecutar(c, () => planRecibo({
    cuenta, nombre: String(cliente.CLI_NOMBRE), fecha: dia, fechaCaja: dia, usuario: USUARIO_SISTEMA, terminal: c.e.terminal, pagos,
    aplicaciones: aplicadas.map((a) => ({ tipo: a.pendiente.tipo, numero: a.pendiente.numero, importe: a.importe, saldado: a.saldado })),
  }))
  return { clave: formatear(contadores.clave, CLAVE_DOC), numero: contadores.numero, cuenta, saldados: aplicadas.filter((a) => a.saldado).map((a) => `${a.pendiente.tipo} ${a.pendiente.numero}`) }
}

