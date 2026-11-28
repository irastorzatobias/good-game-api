// Ajustes de saldo de cuenta corriente (saldo anterior, AN) de clientes y proveedores.

import { planSaldoAnterior } from '../../acciones/saldoAnterior.ts'
import { ahora, hoy } from '../../fechas.ts'
import { HttpError } from '../../http.ts'
import type { Deps } from '../deps.ts'
import { contexto, ejecutar, fecha, numero, texto } from './comun.ts'
import { proveedor } from './proveedores.ts'

/**
 * POST /admin/sistema/saldos-anteriores — body: { clipro: "C" | "P", cuenta (CLI_CODIGO o cuenta del proveedor),
 * importe (con signo: positivo, la cuenta debe más; negativo, menos), observacion (el motivo), fecha? (hoy) }.
 */
export async function saldoAnteriorEnSistema(d: Deps, admin: string, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  const clipro = texto(body, 'clipro').toUpperCase()
  if (clipro !== 'C' && clipro !== 'P') throw new HttpError(400, 'clipro: C (cliente) o P (proveedor)')
  let cuenta: string
  let nombre: string
  if (clipro === 'C') {
    const cl = c.leer.cliente(texto(body, 'cuenta'))
    if (!cl) throw new HttpError(404, `No existe el cliente ${JSON.stringify(body.cuenta)}`)
    cuenta = String(cl.CLI_CODIGO)
    nombre = String(cl.CLI_NOMBRE)
  } else {
    const p = proveedor(c, texto(body, 'cuenta'))
    cuenta = p.cuenta
    nombre = String(p.fila.PR_NOMBRE)
  }
  const dia = body.fecha === undefined ? hoy() : fecha(body, 'fecha')
  if (dia > hoy()) throw new HttpError(400, 'La fecha no puede ser posterior a hoy')
  const importe = numero(body, 'importe')
  await ejecutar(c, () => planSaldoAnterior({
    clipro, cuenta, fecha: dia, ahora: ahora(), importe, observacion: texto(body, 'observacion'), sucursal: c.e.terminal.sucursal,
  }))
  return { cuenta, nombre, importe, fecha: dia }
}
