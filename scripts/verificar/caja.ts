// Movimientos manuales de caja: los del año sin clave de comprobante (no los generó una venta, un cobro o un pago).
import { planMovimientoCaja } from '../../src/acciones/movimientoCaja.ts'
import { resolver } from '../../src/escritor/plan.ts'
import type { Caso, Datos } from './comun.ts'

export function* casosMovimientoCaja(datos: Datos, desde: string): Generator<Caso | Error> {
  const fecha = desde.replaceAll('-', '')
  const conceptos = new Map([...datos.filas('cod_caja', () => true)].map((c) => [c.COD_NUMERO as number, c.COD_INGEGR as 'I' | 'E']))
  for (const c of datos.filas('caja', (x) => x('CAJ_FECHA_') >= fecha && !x('CAJ_CLAVE_').trim())) {
    const nombre = `caja ${c.CAJ_FECHA_} concepto ${c.CAJ_CONCEP} ${c.CAJ_OBSERV}`
    try {
      const ingegr = conceptos.get(c.CAJ_CONCEP as number)
      if (!ingegr) throw new Error('concepto inexistente')
      const plan = planMovimientoCaja({
        fecha: c.CAJ_FECHA_ as string, concepto: { numero: c.CAJ_CONCEP as number, ingegr }, importe: c.CAJ_IMPORT as number,
        mayor: c.CAJ_DOLAR_ as number, observacion: c.CAJ_OBSERV as string, comentario: c.CAJ_COMENT as string, gasto: c.CAJ_CODGTO as number,
      })
      yield { nombre, planeado: resolver(plan, {}), real: [c] }
    } catch (e) {
      yield new Error(`${nombre}: ${(e as Error).message}`)
    }
  }
}
