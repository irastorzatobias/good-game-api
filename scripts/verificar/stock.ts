// Ajustes de stock y cotizaciones: cada registro real del año contra el plan armado con sus mismos datos.
import { planAjusteStock } from '../../src/acciones/ajusteStock.ts'
import { planCotizacion } from '../../src/acciones/cotizacion.ts'
import { resolver } from '../../src/escritor/plan.ts'
import type { Caso, Datos } from './comun.ts'

export function* casosAjuste(datos: Datos, desde: string): Generator<Caso | Error> {
  const fecha = desde.replaceAll('-', '')
  // Solo los ajustes a mano: los "AJUSTE POR RMA" (con proveedor, hora y usuario) los graba el seguimiento de RMA y los
  // "ARMA ART." (con hora) el armado de kits.
  const manual = (c: (k: string) => string) => c('AS_FECHA__') >= fecha && !c('AS_PROVEED').trim() && !c('AS_CONCEP_').startsWith('ARMA ART.') && !['', 'TEXTO_'].includes(c('AS_ARTICUL').trim())
  for (const a of datos.filas('ajustock', manual)) {
    const nombre = `ajuste ${a.AS_NUMERO_}`
    try {
      const plan = planAjusteStock({
        articulo: a.AS_ARTICUL as string, cantidad: a.AS_CANTID_ as number, concepto: a.AS_CONCEP_ as string,
        fecha: a.AS_FECHA__ as string, sucursal: a.AS_SUCURSA as string,
      })
      yield { nombre, planeado: resolver(plan, { numero: Number(a.AS_NUMERO_) }), real: [a] }
    } catch (e) {
      yield new Error(`${nombre}: ${(e as Error).message}`)
    }
  }
}

export function* casosCotizacion(datos: Datos, desde: string): Generator<Caso | Error> {
  const fecha = desde.replaceAll('-', '')
  for (const c of datos.filas('dolar_cotiz', (x) => x('DC_FECHA_') >= fecha)) {
    const plan = planCotizacion({ fecha: c.DC_FECHA_ as string, hora: c.DC_HORA__ as string, cotizacion: c.DC_COTIZA as number })
    yield { nombre: `cotización ${c.DC_FECHA_} ${c.DC_HORA__}`, planeado: resolver(plan, {}), real: [c] }
  }
}
