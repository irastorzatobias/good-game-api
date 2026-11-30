// Ventas de un período, como "Detalle de ventas diarias", "Resumen de ventas mensual" y "Consolidado de ventas" de
// sistema.exe: lo facturado (menos las notas de crédito) agrupado por día, mes, usuario, cliente, artículo o rubro.
// Opcionalmente suma las notas de venta que nunca se facturaron. Solo lee.
import type { Fila } from '../../dbf/tabla.ts'
import { HttpError } from '../../http.ts'
import { hoy } from '../../fechas.ts'
import type { Deps } from '../deps.ts'

const FECHA = /^\d{4}-\d{2}-\d{2}$/
const r2 = (n: number) => Math.round(n * 100) / 100
const AGRUPAR = ['dia', 'mes', 'usuario', 'cliente', 'articulo', 'rubro'] as const
type Agrupar = (typeof AGRUPAR)[number]
/** Cuánto suma cada tipo: la factura suma, la nota de crédito resta. */
const SIGNO: Record<string, number> = { FC: 1, FE: 1, NC: -1, CE: -1 }

type Grupo = { clave: string; nombre: string; comprobantes: number; cantidad: number; neto: number; total: number }

/**
 * `?desde=&hasta=` (por defecto, el mes en curso), `agrupar` (dia, mes, usuario, cliente, articulo, rubro) y `nv=si`
 * para sumar las notas de venta sin facturar. Por artículo y por rubro se suman los renglones (cantidad × precio, con
 * su bonificación); el resto, el total de cada comprobante.
 */
export function consultarVentas(d: Deps, query: URLSearchParams) {
  const hasta = query.get('hasta') || hoy()
  const desde = query.get('desde') || `${hasta.slice(0, 8)}01`
  if (!FECHA.test(desde) || !FECHA.test(hasta)) throw new HttpError(400, 'Fechas inválidas (AAAA-MM-DD)')
  const agrupar = (query.get('agrupar') ?? 'dia') as Agrupar
  if (!AGRUPAR.includes(agrupar)) throw new HttpError(400, `No se puede agrupar por ${agrupar}`)
  const conNv = query.get('nv') === 'si'

  const docs = d.sistema.documentosEntre(desde, hasta, (c) =>
    c('DOC_CLIPRO') === 'C' && c('DOC_ANULED') !== 'T' && (c('DOC_TIPDOC') in SIGNO || (conNv && c('DOC_TIPDOC') === 'NV')))
  // Una NV que nombra una factura (DOC_NOTVTA) ya está contada en la factura. Se buscan facturas de todo el historial
  // cercano: la factura puede ser posterior al período.
  const facturadas = conNv ? new Set(d.sistema.documentosEntre(desde, '9999-12-31', (c) => c('DOC_CLIPRO') === 'C' && c('DOC_NOTVTA') !== '')
    .map((x) => String(x.DOC_NOTVTA))) : new Set<string>()
  const ventas = docs.filter((x) => x.DOC_TIPDOC !== 'NV' || !facturadas.has(String(x.DOC_NRODOC)))
  const signo = (x: Fila) => SIGNO[String(x.DOC_TIPDOC)] ?? 1

  const grupos = new Map<string, Grupo>()
  const sumar = (clave: string, nombre: string, doc: string, cantidad: number, neto: number, total: number) => {
    const g = grupos.get(clave) ?? { clave, nombre, comprobantes: 0, cantidad: 0, neto: 0, total: 0, docs: new Set<string>() }
    const conDocs = g as Grupo & { docs: Set<string> }
    conDocs.docs.add(doc)
    g.comprobantes = conDocs.docs.size
    g.cantidad = r2(g.cantidad + cantidad)
    g.neto = r2(g.neto + neto)
    g.total = r2(g.total + total)
    grupos.set(clave, g)
  }

  if (agrupar === 'articulo' || agrupar === 'rubro') {
    const rubros = d.sistema.rubrosPorCodigo()
    const renglones = d.sistema.renglones(ventas.map((x) => String(x.DOC_CLAVE_)))
    for (const x of ventas) {
      for (const r of renglones.get(String(x.DOC_CLAVE_)) ?? []) {
        if (String(r.DCC_ARTICU).endsWith('TEXTO_')) continue
        const codigo = String(r.DCC_ARTICU).slice(1).trim()
        const cantidad = signo(x) * (Number(r.DCC_CANTID) || 0)
        const importe = cantidad * (Number(r.DCC_PRECIO) || 0) * (1 - (Number(r.DCC_BONIFI) || 0) / 100)
        if (agrupar === 'articulo') sumar(codigo, String(r.AR_DESC ?? '').trim(), String(x.DOC_CLAVE_), cantidad, 0, importe)
        else {
          const rubro = String(d.sistema.articulos().get(codigo)?.AR_RUBR ?? '')
          sumar(rubro || '—', rubros.get(rubro) ?? 'Sin rubro', String(x.DOC_CLAVE_), cantidad, 0, importe)
        }
      }
    }
  } else {
    const clientes = d.sistema.clientesPorCodigo()
    for (const x of ventas) {
      const s = signo(x)
      const neto = s * ((Number(x.DOC_NETO_1) || 0) + (Number(x.DOC_NETO_2) || 0))
      const total = s * (Number(x.DOC_TOTAL_) || 0)
      const fecha = String(x.DOC_FECEMI)
      const [clave, nombre] =
        agrupar === 'dia' ? [fecha, fecha]
        : agrupar === 'mes' ? [fecha.slice(0, 7), fecha.slice(0, 7)]
        : agrupar === 'usuario' ? [String(x.DOC_USUARI ?? '').trim() || '—', String(x.DOC_USUARI ?? '').trim() || 'Sin usuario']
        : [String(x.DOC_CUENTA), String(clientes.get(String(x.DOC_CUENTA))?.CLI_NOMBRE ?? x.DOC_CUENTA).trim()]
      sumar(clave, nombre, String(x.DOC_CLAVE_), 0, neto, total)
    }
  }

  const lista = [...grupos.values()].map(({ clave, nombre, comprobantes, cantidad, neto, total }) => ({ clave, nombre, comprobantes, cantidad, neto, total }))
  lista.sort(agrupar === 'dia' || agrupar === 'mes' ? (a, b) => b.clave.localeCompare(a.clave) : (a, b) => b.total - a.total)
  return {
    desde,
    hasta,
    agrupar,
    total: {
      comprobantes: ventas.length,
      facturado: r2(ventas.filter((x) => x.DOC_TIPDOC !== 'NV').reduce((s, x) => s + signo(x) * (Number(x.DOC_TOTAL_) || 0), 0)),
      notasDeVenta: r2(ventas.filter((x) => x.DOC_TIPDOC === 'NV').reduce((s, x) => s + (Number(x.DOC_TOTAL_) || 0), 0)),
    },
    grupos: lista,
  }
}
