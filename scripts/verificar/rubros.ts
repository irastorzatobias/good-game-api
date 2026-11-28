// Rubros y subrubros: los registros que hay contra el plan armado con su nombre (código y formato).
import { planAltaRubro, planAltaSubrubro } from '../../src/acciones/rubro.ts'
import { resolver } from '../../src/escritor/plan.ts'
import type { Caso, Datos } from './comun.ts'

export function* casosRubro(datos: Datos): Generator<Caso | Error> {
  for (const r of datos.filas('rubros', () => true)) {
    const nombre = `rubro ${r.RU_CODIGO} ${r.RU_DESCRI}`
    try {
      yield { nombre, planeado: resolver(planAltaRubro(r.RU_DESCRI as string), { codigo: Number(r.RU_CODIGO) }), real: [r] }
    } catch (e) {
      yield new Error(`${nombre}: ${(e as Error).message}`)
    }
  }
  for (const s of datos.filas('subrubro', () => true)) {
    const nombre = `subrubro ${s.SUB_RUBRO_}-${s.SUB_CODIGO} ${s.SUB_DESCRI}`
    try {
      yield { nombre, planeado: resolver(planAltaSubrubro(Number(s.SUB_RUBRO_), s.SUB_DESCRI as string), { codigo: Number(s.SUB_CODIGO) }), real: [s] }
    } catch (e) {
      yield new Error(`${nombre}: ${(e as Error).message}`)
    }
  }
}
