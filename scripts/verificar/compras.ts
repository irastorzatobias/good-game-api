// Comprobantes de proveedores (compras de mercadería y gastos): cada uno vigente del año contra el plan armado con sus
// renglones (o sus netos), percepción y formas de pago. Compara docum, doccuer, for_pago, chqprop y caja; el stock y
// los cheques entregados cambian sobre registros existentes y no se comparan con una sola copia.
import { planCompra, type TipoCompra } from '../../src/acciones/compra.ts'
import { CLAVE_DOC, leerFormato, resolver } from '../../src/escritor/plan.ts'
import type { Fila } from '../../src/dbf/tabla.ts'
import { enOrden, recno, type Caso, type Datos } from './comun.ts'
import { pago } from './pagos.ts'

const TIPOS = ['FC', 'NC', 'ND', 'FE', 'CE', 'DE']

export function* casosCompra(datos: Datos, desde: string): Generator<Caso | Error> {
  const fecha = desde.replaceAll('-', '')
  const docs = [...datos.filas('docum', (c) => c('DOC_CLIPRO') === 'P' && TIPOS.includes(c('DOC_TIPDOC').trim()) && c('DOC_FECEMI') >= fecha && c('DOC_ANULED') !== 'T')]
  const claves = new Set(docs.map((r) => r.DOC_CLAVE_ as string))
  const sub = (tabla: string, campo: string) => {
    const m = new Map<string, Fila[]>()
    for (const x of datos.filas(tabla, (c) => claves.has(c(campo)))) {
      const k = String(x[campo])
      if (!m.has(k)) m.set(k, [])
      m.get(k)!.push(x)
    }
    return m
  }
  const renglones = sub('doccuer', 'DCC_CLAVE_')
  const formas = sub('for_pago', 'FP_CODIGO')
  const cajas = sub('caja', 'CAJ_CLAVE_')
  const propios = sub('chqprop', 'CP_CODIGO')
  const proveedores = new Map([...datos.filas('proveedo', () => true)].map((p) => [`${p.PR_SUCURS}${String(p.PR_CODIGO).padStart(6)}`, p.PR_NOMBRE as string]))
  for (const d of docs) {
    const clave = d.DOC_CLAVE_ as string
    const nombre = `${d.DOC_TIPDOC} ${String(d.DOC_NRODOC).trim()}`
    try {
      const rs = renglones.get(clave) ?? []
      const fps = formas.get(clave) ?? []
      const cps = (propios.get(clave) ?? []).sort((a, b) => recno(a.CP_CLAVE__) - recno(b.CP_CLAVE__))
      const cj = cajas.get(clave) ?? []
      const renglonesCompra = rs.map((r) => ({ articulo: r.DCC_ARTICU as string, cantidad: r.DCC_CANTID as number, precio: r.DCC_PRECIO as number, tasa: r.DCC_TASIVA as number }))
      // El orden de las tasas en la cabecera: el de los renglones si coincide; si no, el de la cabecera.
      const netos = [{ tasa: d.DOC_TASIVA as number, neto: d.DOC_NETO_1 as number }, { tasa: d.DOC_TASIV2 as number, neto: d.DOC_NETO_2 as number }]
        .filter((n, i) => i === 0 || n.neto || n.tasa)
      const plan = planCompra({
        cuenta: d.DOC_CUENTA as string, nombre: (cj[0]?.CAJ_COMENT as string) || (proveedores.get(d.DOC_CUENTA as string) ?? ''), tipo: (d.DOC_TIPDOC as string).trim() as TipoCompra,
        numero: String(d.DOC_NRODOC).trim(), fecha: d.DOC_FECEMI as string, fechaCaja: d.DOC_F_CAJA as string, periodo: d.DOC_PERIOD as string,
        usuario: d.DOC_USUARI as string, terminal: { machin: d.DOC_MACHIN as string, maquin: d.DOC_MAQUIN as number, sucursal: d.DOC_SUCURS as string },
        renglones: renglonesCompra, netos: rs.length ? [] : netos,
        vencimiento: (d.DOC_FECVTO as string) ?? undefined, dolar: d.DOC_DOLAR_ as number, gasto: String(d.DOC_GASTO_).trim() || undefined,
        observacion: d.DOC_OBSERV as string, noGravado: d.DOC_NOGRAV as number,
        percepcion: (d.DOC_PERCEP as number) ? { tipo: String(d.DOC_TIPO_P).toUpperCase() as 'B' | 'I', porcentaje: d.DOC_P_PERC as number } : undefined,
        pagos: fps.map(pago),
      })
      const contadores: Record<string, number> = { clave: leerFormato(clave, CLAVE_DOC)!, caja: (cj[0]?.CAJ_CODIGO as number) ?? 0 }
      let n = 0
      fps.forEach((f, i) => f.FP_T_PAGO === 'P' && cps[n] && (contadores[`propio${i}`] = recno(cps[n++].CP_CLAVE__)))
      const altas = resolver(plan, contadores)
      yield { nombre, planeado: enOrden(altas, ['docum', 'doccuer', 'for_pago', 'chqprop', 'caja']), real: [d, ...rs, ...fps, ...cps, ...cj] }
    } catch (e) {
      yield new Error(`${nombre}: ${(e as Error).message}`)
    }
  }
}
