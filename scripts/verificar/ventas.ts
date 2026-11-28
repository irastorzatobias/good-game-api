// Nota de venta (NV) y presupuesto (PR): para cada comprobante vigente del año, el plan con los mismos datos.
import { planNotaDeVenta, planPresupuesto, type EntradaNv, type RenglonNv } from '../../src/acciones/notaDeVenta.ts'
import { CLAVE_DOC, leerFormato, resolver, type Plan } from '../../src/escritor/plan.ts'
import { enOrden, type Caso, type Datos } from './comun.ts'

export function* casosVenta(datos: Datos, tipo: 'NV' | 'PR', desde: string): Generator<Caso | Error> {
  const plan: (e: EntradaNv) => Plan = tipo === 'NV' ? planNotaDeVenta : planPresupuesto
  const renglones = datos.agrupar('doccuer', 'DCC_CLAVE_')
  const textos = datos.agrupar('doctexto', 'DT_CLAVE__')
  const fecha = desde.replaceAll('-', '')
  for (const d of datos.filas('docum', (c) => c('DOC_TIPDOC') === tipo && c('DOC_FECEMI') >= fecha)) {
    const nro = d.DOC_NRODOC as string
    const clave = d.DOC_CLAVE_ as string
    const rs = renglones.get(clave) ?? []
    const ts = textos.get(clave) ?? []
    const txt = new Map(ts.map((t) => [t.DT_RENGLON as string, t.DT_DESCRIP as string]))
    try {
      const entrada: EntradaNv = {
        cuenta: d.DOC_CUENTA as string,
        fecha: d.DOC_FECEMI as string,
        usuario: d.DOC_USUARI as string,
        puntoDeVenta: nro.slice(1, 5),
        lista: d.DOC_CUOTAS as number,
        dolar: d.DOC_DOLAR_ as number,
        observacion: d.DOC_OBSERV as string,
        bonificacion: d.DOC_PORBON as number,
        terminal: { machin: d.DOC_MACHIN as string, maquin: d.DOC_MAQUIN as number, sucursal: d.DOC_SUCURS as string },
        renglones: rs.map((r, n): RenglonNv => {
          const texto = r.DCC_ARTICU === 'TEXTO_' ? txt.get(String(n + 1)) : undefined
          return {
            articulo: texto === undefined ? (r.DCC_ARTICU as string) : undefined,
            texto,
            cantidad: r.DCC_CANTID as number,
            precio: r.DCC_PRECIO as number,
            tasaIva: r.DCC_TASIVA as number,
            bonificacion: r.DCC_BONIFI as number,
          }
        }),
      }
      const altas = resolver(plan(entrada), { clave: leerFormato(clave, CLAVE_DOC)!, numero: Number(nro.slice(5)) })
      yield { nombre: nro, planeado: enOrden(altas, ['doccuer', 'doctexto', 'docum']), real: [...rs, ...ts, d] }
    } catch (e) {
      yield new Error(`${nro}: ${(e as Error).message}`)
    }
  }
}
