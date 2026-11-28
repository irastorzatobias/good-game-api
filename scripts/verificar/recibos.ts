// Recibos de cobranza: cada recibo de cliente del año contra el plan armado con sus formas de pago y lo que canceló.
// Compara recibos, for_pago, cheques, mov_tarj, caja y la cabecera. Lo que cambia en los comprobantes cancelados
// (DOC_HOWPAG, DOC_PAGADO) no se puede comparar con una sola copia.
import { planRecibo, type Pago, type Retencion } from '../../src/acciones/recibo.ts'
import { CLAVE_DOC, leerFormato, resolver } from '../../src/escritor/plan.ts'
import type { Fila } from '../../src/dbf/tabla.ts'
import { enOrden, type Caso, type Datos } from './comun.ts'

const corte = (v: string, desde: number, largo: number) => v.slice(desde - 1, desde - 1 + largo).trim()
const fechaVisor = (v: string) => {
  const f = corte(v, 53, 8)
  return /^\d\d\/\d\d\/\d\d$/.test(f) ? `20${f.slice(6, 8)}-${f.slice(3, 5)}-${f.slice(0, 2)}` : ''
}

function pago(fp: Fila): Pago {
  const v = String(fp.FP_VIEWER)
  const importe = fp.FP_IMPORT as number
  switch (fp.FP_T_PAGO) {
    case 'E':
      return { medio: 'efectivo', importe }
    case 'C':
      return { medio: 'cheque', importe, banco: corte(v, 3, 15), plaza: corte(v, 19, 15), numero: corte(v, 35, 15), fecha: fechaVisor(v), cuitTitular: fp.FP_CUIT_T_ as string, titular: fp.FP_NOM_T_ as string }
    case 'T':
      return {
        medio: 'tarjeta', importe, tarjeta: { codigo: fp.FP_COD_TAR as number, nombre: corte(v, 3, 15) }, cupon: corte(v, 35, 15),
        cuotas: Number(fp.FP_COD_BCO) || undefined, documento: fp.FP_CUIT_T_ as string, titular: fp.FP_NOM_T_ as string,
      }
    case 'G': case 'I': case 'O': case 'U':
      return { medio: 'retencion', importe, tipo: fp.FP_T_PAGO as Retencion, numero: corte(v, 35, 18) }
    default:
      throw new Error(`medio ${JSON.stringify(fp.FP_T_PAGO)} no soportado`)
  }
}

const recno = (clave: unknown) => Number(String(clave).slice(1))

export function* casosRecibo(datos: Datos, desde: string): Generator<Caso | Error> {
  const fecha = desde.replaceAll('-', '')
  const res = [...datos.filas('docum', (c) => c('DOC_TIPDOC') === 'RE' && c('DOC_CLIPRO') === 'C' && c('DOC_FECEMI') >= fecha)]
  const claves = new Set(res.map((r) => r.DOC_CLAVE_ as string))
  const nros = new Set(res.map((r) => 'RE ' + String(r.DOC_NRODOC).trim()))
  const sub = (tabla: string, campo: string, set: Set<string>, f: (v: string) => string = (v) => v) => {
    const m = new Map<string, Fila[]>()
    for (const x of datos.filas(tabla, (c) => set.has(f(c(campo))))) {
      const k = f(String(x[campo]))
      if (!m.has(k)) m.set(k, [])
      m.get(k)!.push(x)
    }
    return m
  }
  const recibos = sub('recibos', 'RE_CLAVE__', claves)
  const formas = sub('for_pago', 'FP_CODIGO', claves)
  const cajas = sub('caja', 'CAJ_CLAVE_', claves)
  const tarjetas = sub('mov_tarj', 'CP_KEYDOC', claves)
  const cheques = sub('cheques', 'CH_RECIB', nros, (v) => v.trim())
  const clientes = new Map([...datos.filas('clientes', () => true)].map((c) => [c.CLI_CODIGO as string, c.CLI_NOMBRE as string]))
  for (const d of res) {
    const clave = d.DOC_CLAVE_ as string
    const nro = String(d.DOC_NRODOC).trim()
    const nombre = `RE ${nro}`
    try {
      const fps = formas.get(clave) ?? []
      const chs = (cheques.get('RE ' + nro) ?? []).sort((a, b) => (a.CH_INTER as number) - (b.CH_INTER as number))
      const tjs = tarjetas.get(clave) ?? []
      const cj = cajas.get(clave) ?? []
      const plan = planRecibo({
        cuenta: d.DOC_CUENTA as string, nombre: clientes.get(d.DOC_CUENTA as string) ?? '', fecha: d.DOC_FECEMI as string,
        fechaCaja: d.DOC_F_CAJA as string, usuario: d.DOC_USUARI as string,
        terminal: { machin: d.DOC_MACHIN as string, maquin: d.DOC_MAQUIN as number, sucursal: d.DOC_SUCURS as string },
        pagos: fps.map(pago),
        aplicaciones: (recibos.get(clave) ?? []).map((r) => ({ tipo: r.RE_TIPODOC as string, numero: r.RE_NRO_DOC as string, importe: r.RE_IMPORTE as number, saldado: false })),
      })
      const contadores: Record<string, number> = { clave: leerFormato(clave, CLAVE_DOC)!, numero: Number(nro), caja: (cj[0]?.CAJ_CODIGO as number) ?? 0, interno: (chs[0]?.CH_INTER as number) ?? 0 }
      chs.forEach((c, i) => (contadores[`cheque${i}`] = recno(c.CH_CLAVE_)))
      fps.filter((f) => f.FP_T_PAGO === 'T').forEach((_, i) => {
        const t = tjs[i]
        if (t) contadores[`cupon${fps.findIndex((f, n) => f.FP_T_PAGO === 'T' && fps.slice(0, n + 1).filter((g) => g.FP_T_PAGO === 'T').length === i + 1)}`] = recno(t.CP_CLAVE_)
      })
      const altas = resolver(plan, contadores)
      const orden = ['recibos', 'for_pago', 'cheques', 'mov_tarj', 'caja', 'docum']
      yield { nombre, planeado: enOrden(altas, orden), real: [...(recibos.get(clave) ?? []), ...fps, ...chs, ...tjs, ...cj, d] }
    } catch (e) {
      yield new Error(`${nombre}: ${(e as Error).message}`)
    }
  }
}
