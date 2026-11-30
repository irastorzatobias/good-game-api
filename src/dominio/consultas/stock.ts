// Consultas de stock, como "Existencia valuada" y "Control de stock" de sistema.exe: cuánto vale lo que hay (stock por
// costo, por rubro) y cada entrada y salida de un artículo. Solo leen.
import type { Fila } from '../../dbf/tabla.ts'
import { HttpError } from '../../http.ts'
import { cod, plano } from '../../sistema/consultas.ts'
import type { Deps } from '../deps.ts'
import { numeroVisible } from './comprobantes.ts'

const r2 = (n: number) => Math.round(n * 100) / 100

/**
 * Existencia valuada: los artículos activos con stock (`?todos=si` también los de stock cero o negativo), con su costo
 * en dólares y lo que vale lo que hay (stock × costo). `rubro` filtra; `q` busca en código y descripción.
 */
export function existenciaValuada(d: Deps, query: URLSearchParams) {
  const rubro = query.get('rubro') ?? ''
  const todos = query.get('todos') === 'si'
  const palabras = plano(query.get('q') ?? '').split(/\s+/).filter(Boolean)
  const rubros = d.sistema.rubrosPorCodigo()
  const articulos = [...d.sistema.articulos().values()]
    .filter((a) => a.AR_ACTIVO === 'S' && (todos || Number(a.AR_CANT) > 0))
    .filter((a) => !rubro || String(a.AR_RUBR) === rubro)
    .filter((a) => !palabras.length || palabras.every((p) => plano(`${a.AR_CODI} ${a.AR_DESC}`).includes(p)))
    .map((a) => {
      const stock = Number(a.AR_CANT) || 0
      const costo = Number(a.AR_COST) || 0
      return {
        codigo: String(a.AR_CODI).trim(),
        descripcion: String(a.AR_DESC).trim(),
        rubro: String(a.AR_RUBR),
        stock,
        minimo: Number(a.AR_MINI) || 0,
        costo,
        valor: r2(stock * costo),
      }
    })
    .sort((a, b) => a.descripcion.localeCompare(b.descripcion, 'es'))

  const porRubro = new Map<string, { rubro: string; nombre: string; articulos: number; unidades: number; valor: number }>()
  for (const a of articulos) {
    const r = porRubro.get(a.rubro) ?? { rubro: a.rubro, nombre: rubros.get(a.rubro) ?? `Rubro ${a.rubro}`, articulos: 0, unidades: 0, valor: 0 }
    r.articulos++
    r.unidades = r2(r.unidades + a.stock)
    r.valor = r2(r.valor + a.valor)
    porRubro.set(a.rubro, r)
  }
  return {
    rubros: [...rubros].map(([codigo, nombre]) => ({ codigo, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
    total: { articulos: articulos.length, unidades: r2(articulos.reduce((s, a) => s + a.stock, 0)), valor: r2(articulos.reduce((s, a) => s + a.valor, 0)) },
    porRubro: [...porRubro.values()].sort((a, b) => b.valor - a.valor),
    articulos,
  }
}

/**
 * Qué mueve el stock: las facturas y notas de crédito, de venta y de compra (la NV y el presupuesto no lo tocan) y los
 * ajustes. Cuánto entra (+) o sale (−) por unidad del renglón.
 */
function sentido(x: Fila): 1 | -1 | 0 {
  const t = String(x.DOC_TIPDOC)
  const factura = t === 'FC' || t === 'FE'
  const credito = t === 'NC' || t === 'CE'
  if (!factura && !credito) return 0
  const venta = x.DOC_CLIPRO !== 'P'
  return (venta === factura) ? -1 : 1
}

/**
 * Control de stock de un artículo: cada entrada y salida desde `?desde=` (por defecto, todo), de la más nueva a la más
 * vieja, con el stock que quedó después de cada una (contado hacia atrás desde el stock de hoy).
 */
export function movimientosArticulo(d: Deps, codigo: string, query: URLSearchParams) {
  const a = d.sistema.articulos().get(codigo.trim())
  if (!a) throw new HttpError(404, 'Ese artículo no está en el sistema')
  const desde = query.get('desde') ?? ''
  const compuesto = cod(codigo.trim())
  const clientes = d.sistema.clientesPorCodigo()
  const proveedores = d.sistema.proveedores()

  const deComprobantes = d.sistema.renglonesDeArticulo(compuesto).flatMap((r) => {
    const x = d.sistema.documentoPorClave(String(r.DCC_CLAVE_))
    const signo = x && x.DOC_ANULED !== true ? sentido(x) : 0
    if (!x || !signo) return []
    const cuenta = String(x.DOC_CUENTA)
    return [{
      fecha: String(x.DOC_FECEMI),
      orden: String(x.DOC_CLAVE_),
      clave: String(x.DOC_CLAVE_) as string | null,
      tipo: String(x.DOC_TIPDOC),
      numero: numeroVisible(x.DOC_NRODOC),
      detalle: String((x.DOC_CLIPRO === 'P' ? proveedores.get(cuenta)?.PR_NOMBRE : clientes.get(cuenta)?.CLI_NOMBRE) ?? '').trim(),
      cantidad: signo * (Number(r.DCC_CANTID) || 0),
    }]
  })
  const deAjustes = d.sistema.ajustesDeArticulo(compuesto).filter((x) => x.AS_ANULED_ !== true).map((x) => ({
    fecha: String(x.AS_FECHA__),
    orden: `AJ${String(x.AS_NUMERO_).padStart(8, '0')}`,
    clave: null,
    tipo: 'AJ',
    numero: String(x.AS_NUMERO_),
    detalle: String(x.AS_CONCEP_ ?? '').trim(),
    cantidad: Number(x.AS_CANTID_) || 0,
  }))

  const todos = [...deComprobantes, ...deAjustes].sort((p, q) => q.fecha.localeCompare(p.fecha) || q.orden.localeCompare(p.orden))
  let stock = Number(a.AR_CANT) || 0
  const movimientos = todos.map(({ orden: _, ...m }) => {
    const despues = stock
    stock -= m.cantidad
    return { ...m, stock: despues }
  })
  return {
    articulo: { codigo: String(a.AR_CODI).trim(), descripcion: String(a.AR_DESC).trim(), stock: Number(a.AR_CANT) || 0 },
    movimientos: desde ? movimientos.filter((m) => m.fecha >= desde) : movimientos,
  }
}
