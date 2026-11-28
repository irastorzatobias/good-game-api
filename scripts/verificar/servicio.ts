// Ingreso de órdenes de reparación: cada orden del año (y su equipo, si se dio de alta con ella) contra el plan.
// EQ_CLIENTE puede diferir si después el equipo se pasó a otra cuenta.
import { planIngresoOrden } from '../../src/acciones/ordenReparacion.ts'
import { resolver } from '../../src/escritor/plan.ts'
import type { Caso, Datos } from './comun.ts'

export function* casosIngresoOrden(datos: Datos, desde: string): Generator<Caso | Error> {
  const fecha = desde.replaceAll('-', '')
  const ordenes = [...datos.filas('ord_repa', (c) => c('OR_FEC_ING') >= fecha)]
  // Equipo nuevo = el que tiene un número más alto que todos los de órdenes anteriores (se dio de alta con esta).
  const equipos = new Map([...datos.filas('equipos', () => true)].map((e) => [e.EQ_NUMERO_ as string, e]))
  const usados = new Map<string, number>()
  for (const o of datos.filas('ord_repa', () => true)) usados.set(o.OR_EQUIPO_ as string, (usados.get(o.OR_EQUIPO_ as string) ?? 0) + 1)
  let maxAnterior = 0
  for (const o of datos.filas('ord_repa', (c) => c('OR_FEC_ING') < fecha)) maxAnterior = Math.max(maxAnterior, Number(o.OR_EQUIPO_))
  for (const o of ordenes) {
    const nombre = `orden ${o.OR_NUMERO_}`
    const eq = equipos.get(o.OR_EQUIPO_ as string)
    const nuevo = !!eq && Number(eq.EQ_NUMERO_) > maxAnterior && usados.get(o.OR_EQUIPO_ as string) === 1
    maxAnterior = Math.max(maxAnterior, Number(o.OR_EQUIPO_))
    try {
      const plan = planIngresoOrden({
        cliente: o.OR_CLIENTE as string,
        equipo: nuevo ? { producto: eq!.EQ_PRODUCT as string, serie: eq!.EQ_SERIE__ as string, color: eq!.EQ_COLOR__ as string, observacion: eq!.EQ_OBSERVA as string } : { numero: o.OR_EQUIPO_ as string },
        falla: o.OR_FALLA__ as string, fallaMas: [o.OR_FALLA1_ as string, o.OR_FALLA2_ as string], accesorios: o.OR_ACCESOR as string,
        fecha: o.OR_FEC_ING as string, hora: o.OR_HOR_ING as string, prometida: { fecha: o.OR_FEC_PRO as string, hora: o.OR_HOR_PRO as string },
        lugar: o.OR_LUGAR__ as 'T' | 'D',
      })
      const altas = resolver(plan, { orden: Number(o.OR_NUMERO_), equipo: Number(o.OR_EQUIPO_) })
      yield { nombre, planeado: altas, real: nuevo ? [eq!, o] : [o] }
    } catch (e) {
      yield new Error(`${nombre}: ${(e as Error).message}`)
    }
  }
}
