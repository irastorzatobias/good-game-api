// Saldo anterior (AN): cada ajuste vigente del año contra el plan con su cuenta, importe, motivo y fecha de carga.
import { planSaldoAnterior } from '../../src/acciones/saldoAnterior.ts'
import { resolver } from '../../src/escritor/plan.ts'
import type { Caso, Datos } from './comun.ts'

export function* casosSaldoAnterior(datos: Datos, desde: string): Generator<Caso | Error> {
  const t = datos.tabla('docum')
  const fecha = desde.replaceAll('-', '')
  for (let i = 0; i < t.cantidad; i++) {
    if (t.borrado(i) || t.crudo(i, 'DOC_TIPDOC') !== 'AN' || t.crudo(i, 'DOC_FECEMI') < fecha) continue
    const d = t.fila(i)
    const nombre = `AN ${d.DOC_CLIPRO} ${d.DOC_CUENTA} ${d.DOC_FECEMI}`
    try {
      const n = String(d.DOC_NRODOC).trim()
      const ahora = `${n.slice(1, 5)}-${n.slice(5, 7)}-${n.slice(7, 9)}T${n.slice(9, 11)}:${n.slice(11, 13)}`
      const plan = planSaldoAnterior({
        clipro: d.DOC_CLIPRO as 'C' | 'P', cuenta: d.DOC_CUENTA as string, fecha: d.DOC_FECEMI as string, ahora, importe: d.DOC_TOTAL_ as number,
        observacion: d.DOC_OBSERV as string, sucursal: d.DOC_SUCURS as string,
      })
      yield { nombre, planeado: resolver(plan, { clave: i + 1 }), real: [d] }
    } catch (e) {
      yield new Error(`${nombre}: ${(e as Error).message}`)
    }
  }
}
