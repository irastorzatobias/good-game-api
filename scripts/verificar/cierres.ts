// Cierres de caja: cada caja cerrada del año contra los acumulados de la anterior más sus movimientos de caja. Los
// cheques en cartera se reconstruyen con las fechas de entrada y salida de cada cheque (los devueltos después, no).
import { planCierreCaja, totalesAlCierre, type TotalesCaja } from '../../src/acciones/cierreCaja.ts'
import { resolver } from '../../src/escritor/plan.ts'
import type { Fila } from '../../src/dbf/tabla.ts'
import type { Caso, Datos } from './comun.ts'

const CAMPOS = ['SC_ENTRADA', 'SC_SALIDA_', 'SC_ENTTAR', 'SC_SALTAR', 'SC_ENTDOL', 'SC_SALDOL', 'SC_ENTCHQ', 'SC_OUTCHQ', 'SC_SALCHQ'] as const
export const totalesDe = (f: Fila) => Object.fromEntries(CAMPOS.map((c) => [c, f[c] as number])) as TotalesCaja

export function* casosCierre(datos: Datos, desde: string): Generator<Caso | Error> {
  const filas = [...datos.filas('sal_caja', (c) => c('SC_FECHA_H') !== '')].sort((a, b) => (a.SC_NUM_CAJ as number) - (b.SC_NUM_CAJ as number))
  const movs = new Map<string, Fila[]>()
  for (const m of datos.filas('caja', (c) => c('CAJ_FECHA_') >= desde.replaceAll('-', '').slice(0, 4) + '0101')) {
    const k = m.CAJ_FECHA_ as string
    if (!movs.has(k)) movs.set(k, [])
    movs.get(k)!.push(m)
  }
  // Los cheques en cartera a un día: recibidos hasta ese día y que no salieron (entregados o depositados) hasta ese día.
  const cheques = [...datos.filas('cheques', () => true)]
  const enCartera = (dia: string) => cheques.filter((c) => c.CH_FECHA && (c.CH_FECHA as string) <= dia && !(c.CH_FECSA && (c.CH_FECSA as string) <= dia))
    .reduce((s, c) => s + (c.CH_IMPOR as number), 0)
  for (let i = 1; i < filas.length; i++) {
    const real = filas[i]
    if ((real.SC_FECHA_D as string) < desde) continue
    const anterior = filas[i - 1]
    const nombre = `caja ${real.SC_NUM_CAJ} (${real.SC_FECHA_D} a ${real.SC_FECHA_H})`
    try {
      const del = [...movs].filter(([f]) => f > (anterior.SC_FECHA_H as string) && f <= (real.SC_FECHA_H as string)).flatMap(([, m]) => m)
      const totales = totalesAlCierre(totalesDe(anterior), del.map((m) => ({
        ingegr: m.CAJ_INGEGR as string, importe: m.CAJ_IMPORT as number, tarjeta: m.CAJ_TARJET as number, dolar: m.CAJ_DOLAR_ as number, cheque: m.CAJ_CHEQUE as number,
      })), enCartera(real.SC_FECHA_H as string))
      const plan = planCierreCaja({ fecha: real.SC_FECHA_H as string, totales, abierta: { desde: real.SC_FECHA_D as string, numero: real.SC_NUM_CAJ as number, nueva: true } })
      yield { nombre, planeado: resolver(plan, {}), real: [real] }
    } catch (e) {
      yield new Error(`${nombre}: ${(e as Error).message}`)
    }
  }
}
