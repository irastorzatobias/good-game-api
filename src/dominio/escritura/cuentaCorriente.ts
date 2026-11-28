// Lo común a cobrar y pagar: aplicar importes a los comprobantes pendientes de una cuenta corriente.

import { HttpError } from '../../http.ts'
import { lista, numero, texto } from './comun.ts'
import type { Pendiente } from './lecturas.ts'

const r2 = (n: number) => Math.round(n * 100) / 100

/** Un comprobante pendiente con lo que se le aplica (con el signo del comprobante) y si queda saldado. */
export type Aplicada = { pendiente: Pendiente; importe: number; saldado: boolean }

/**
 * Las aplicaciones del body ({ tipo, numero, importe }, importe en positivo: lo que se cancela) contra lo pendiente.
 * El importe toma el signo del comprobante (una NC se aplica en negativo) y no puede pasar su saldo. Saldado, como en
 * sistema.exe: |total| − |pagado + aplicado| <= 0.
 */
export function aplicar(body: Record<string, unknown>, pendientes: Pendiente[], filtrar = (_tipo: string) => true): Aplicada[] {
  const usados = new Set<string>()
  return lista(body, 'aplicaciones').filter((a) => filtrar(texto(a, 'tipo').trim().toUpperCase())).map((a) => {
    const tipo = texto(a, 'tipo').trim().toUpperCase()
    const nro = texto(a, 'numero').trim()
    const p = pendientes.find((x) => x.tipo === tipo && x.numero.trim() === nro)
    if (!p) throw new HttpError(409, `${tipo} ${nro} no está pendiente en la cuenta`)
    if (usados.has(tipo + nro)) throw new HttpError(400, `${tipo} ${nro} está dos veces`)
    usados.add(tipo + nro)
    const monto = numero(a, 'importe')
    if (!(monto > 0)) throw new HttpError(400, `El importe a aplicar a ${tipo} ${nro} tiene que ser mayor que cero`)
    if (monto - Math.abs(p.saldo) > 0.005) throw new HttpError(409, `${tipo} ${nro} tiene un saldo de ${Math.abs(p.saldo)}`)
    const importe = p.haber ? -monto : monto
    return { pendiente: p, importe, saldado: r2(Math.abs(p.total) - Math.abs(p.pagado + importe)) <= 0 }
  })
}
