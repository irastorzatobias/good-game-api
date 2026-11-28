// Alta de artículos: los últimos 300 artículos con datos contra el plan armado con su ficha y sus costos. Lo que se
// mueve después (stock, precios actualizados a mano) se ignora en verificar.ts.
import { planAltaArticulo } from '../../src/acciones/articulo.ts'
import { resolver } from '../../src/escritor/plan.ts'
import type { Caso, Datos } from './comun.ts'

export function* casosAltaArticulo(datos: Datos): Generator<Caso | Error> {
  const arts = [...datos.filas('articulo', (c) => c('AR_DESC') !== '')].slice(-300)
  for (const a of arts) {
    const nombre = `artículo ${a.AR_SUCU}-${a.AR_CODI} ${a.AR_DESC}`
    try {
      const n = (v: unknown) => (String(v).trim() === '' ? undefined : Number(v))
      const plan = planAltaArticulo({
        sucursal: String(a.AR_SUCU),
        ficha: {
          descripcion: String(a.AR_DESC), rubro: n(a.AR_RUBR)!, subrubro: n(a.AR_SUBR)!, subsubrubro: n(a.AR_SSUB) ?? null,
          proveedor: String(a.AR_PROV), barras: String(a.AR_PLU_), observacion: String(a.AR_OBSE),
        },
        costos: { costo: a.AR_COST as number, margenes: [a.AR_GANA as number, a.AR_GAN1 as number, a.AR_GAN2 as number], iva: a.AR_IVA_ as number },
      })
      yield { nombre, planeado: resolver(plan, { codigo: Number(a.AR_CODI) }), real: [a] }
    } catch (e) {
      yield new Error(`${nombre}: ${(e as Error).message}`)
    }
  }
}
