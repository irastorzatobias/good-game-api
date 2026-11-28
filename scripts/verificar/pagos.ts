// Órdenes de pago a proveedores: cada orden vigente del año contra el plan armado con sus formas de pago y lo que canceló.
// Compara recibos, for_pago, chqprop, caja y la cabecera (con el neto cancelado). Lo que cambia en los comprobantes
// cancelados y en los cheques entregados no se puede comparar con una sola copia.
import { netoCancelado, planPagoProveedor, type PagoProveedor } from '../../src/acciones/pagoProveedor.ts'
import { CLAVE_DOC, leerFormato, resolver } from '../../src/escritor/plan.ts'
import type { Fila } from '../../src/dbf/tabla.ts'
import { corte, enOrden, fechaVisor, recno, type Caso, type Datos } from './comun.ts'

export function pago(fp: Fila): PagoProveedor {
  const v = String(fp.FP_VIEWER)
  const importe = fp.FP_IMPORT as number
  switch (fp.FP_T_PAGO) {
    case 'E':
      return { medio: 'efectivo', importe }
    case 'D':
      return { medio: 'efectivo', importe, mayor: true }
    case 'V':
      return { medio: 'vuelto', importe: -importe }
    case 'C':
      // La clave del cheque solo sirve para el cambio, que no se compara.
      return { medio: 'chequeTercero', importe, clave: '', banco: corte(v, 3, 15), plaza: corte(v, 19, 15), numero: corte(v, 35, 15), fecha: fechaVisor(v), cuitTitular: fp.FP_CUIT_T_ as string, titular: fp.FP_NOM_T_ as string }
    case 'P':
      return { medio: 'chequePropio', importe, banco: { codigo: fp.FP_COD_BCO as string, nombre: corte(v, 3, 15), sucursal: corte(v, 19, 15) }, numero: corte(v, 35, 18), fecha: fechaVisor(v) }
    default:
      throw new Error(`medio ${JSON.stringify(fp.FP_T_PAGO)} no soportado`)
  }
}

export function* casosPagoProveedor(datos: Datos, desde: string): Generator<Caso | Error> {
  const fecha = desde.replaceAll('-', '')
  // Las anuladas son otra acción (anulación): pierden formas de pago y caja.
  const ops = [...datos.filas('docum', (c) => c('DOC_TIPDOC') === 'RE' && c('DOC_CLIPRO') === 'P' && c('DOC_FECEMI') >= fecha && c('DOC_ANULED') !== 'T')]
  const claves = new Set(ops.map((r) => r.DOC_CLAVE_ as string))
  const sub = (tabla: string, campo: string) => {
    const m = new Map<string, Fila[]>()
    for (const x of datos.filas(tabla, (c) => claves.has(c(campo)))) {
      const k = String(x[campo])
      if (!m.has(k)) m.set(k, [])
      m.get(k)!.push(x)
    }
    return m
  }
  const recibos = sub('recibos', 'RE_CLAVE__')
  const formas = sub('for_pago', 'FP_CODIGO')
  const cajas = sub('caja', 'CAJ_CLAVE_')
  const propios = sub('chqprop', 'CP_CODIGO')
  const proveedores = new Map([...datos.filas('proveedo', () => true)].map((p) => [`${p.PR_SUCURS}${String(p.PR_CODIGO).padStart(6)}`, p.PR_NOMBRE as string]))
  const comprobantes = new Map([...datos.filas('docum', (c) => c('DOC_CLIPRO') === 'P' && c('DOC_TIPDOC') !== 'RE')]
    .map((x) => [`${x.DOC_CUENTA}|${x.DOC_TIPDOC}|${x.DOC_NRODOC}`, x]))
  for (const d of ops) {
    const clave = d.DOC_CLAVE_ as string
    const nro = String(d.DOC_NRODOC).trim()
    const nombre = `OP ${nro}`
    try {
      const fps = formas.get(clave) ?? []
      const cps = (propios.get(clave) ?? []).sort((a, b) => recno(a.CP_CLAVE__) - recno(b.CP_CLAVE__))
      const cj = cajas.get(clave) ?? []
      // Lo pagado antes de cada comprobante no se puede reconstruir con una sola copia: se toma como la primera vez.
      const plan = planPagoProveedor({
        cuenta: d.DOC_CUENTA as string, nombre: proveedores.get(d.DOC_CUENTA as string) ?? '', fecha: d.DOC_FECEMI as string,
        fechaCaja: d.DOC_F_CAJA as string, usuario: d.DOC_USUARI as string,
        terminal: { machin: d.DOC_MACHIN as string, maquin: d.DOC_MAQUIN as number, sucursal: d.DOC_SUCURS as string },
        pagos: fps.map(pago),
        aplicaciones: (recibos.get(clave) ?? []).map((r) => {
          const importe = r.RE_IMPORTE as number
          const doc = comprobantes.get(`${d.DOC_CUENTA}|${r.RE_TIPODOC}|${r.RE_NRO_DOC}`)
          const base = { tipo: r.RE_TIPODOC as string, numero: r.RE_NRO_DOC as string, importe }
          if (base.tipo === 'AF') return { ...base, comprobante: false, neto: netoCancelado(importe) }
          // Un comprobante que ya no está en la copia (borrado después): sin neto, como los ajustes AN.
          const neto = doc ? (doc.DOC_NETO_1 as number) + (doc.DOC_NETO_2 as number) : 0
          return { ...base, comprobante: true, saldado: false, neto: netoCancelado(importe, { total: (doc?.DOC_TOTAL_ as number) ?? importe, pagado: 0, neto, haber: importe < 0 }) }
        }),
      })
      const contadores: Record<string, number> = { clave: leerFormato(clave, CLAVE_DOC)!, numero: Number(nro), caja: (cj[0]?.CAJ_CODIGO as number) ?? 0 }
      let n = 0
      fps.forEach((f, i) => f.FP_T_PAGO === 'P' && cps[n] && (contadores[`propio${i}`] = recno(cps[n++].CP_CLAVE__)))
      const altas = resolver(plan, contadores)
      yield { nombre, planeado: enOrden(altas, ['recibos', 'for_pago', 'chqprop', 'caja', 'docum']), real: [...(recibos.get(clave) ?? []), ...fps, ...cps, ...cj, d] }
    } catch (e) {
      yield new Error(`${nombre}: ${(e as Error).message}`)
    }
  }
}
