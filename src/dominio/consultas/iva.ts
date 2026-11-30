// Libros de IVA de un período, como los de sistema.exe: los comprobantes de venta o de compra imputados a ese mes
// (DOC_PERIOD), con el neto y el IVA de cada alícuota, lo no gravado, las percepciones y el total. Las notas de
// crédito restan. Solo lee: no reemplaza lo que presenta el contador, sirve para controlarlo.
import type { Fila } from '../../dbf/tabla.ts'
import { HttpError } from '../../http.ts'
import type { Deps } from '../deps.ts'
import { numeroVisible } from './comprobantes.ts'

const r2 = (n: number) => Math.round(n * 100) / 100
const n = (v: unknown) => Number(v) || 0
/** Las alícuotas por separado; otra tasa (27 %, 0 %) va en "otras". */
const ALICUOTAS = [21, 10.5] as const
type Importes = { neto21: number; iva21: number; neto105: number; iva105: number; netoOtras: number; ivaOtras: number; noGravado: number; percepcion: number; total: number }
const cero = (): Importes => ({ neto21: 0, iva21: 0, neto105: 0, iva105: 0, netoOtras: 0, ivaOtras: 0, noGravado: 0, percepcion: 0, total: 0 })

function importes(x: Fila, signo: number): Importes {
  const r = cero()
  // Dos alícuotas por comprobante: NETO_1/IVAINS/IVARNI a TASIVA y NETO_2/IVAIN2/IVARN2 a TASIV2.
  for (const [neto, iva, tasa] of [[x.DOC_NETO_1, n(x.DOC_IVAINS) + n(x.DOC_IVARNI), x.DOC_TASIVA], [x.DOC_NETO_2, n(x.DOC_IVAIN2) + n(x.DOC_IVARN2), x.DOC_TASIV2]] as const) {
    if (!n(neto) && !iva) continue
    const k = n(tasa) === ALICUOTAS[0] ? '21' : n(tasa) === ALICUOTAS[1] ? '105' : 'Otras'
    r[`neto${k}` as keyof Importes] += signo * n(neto)
    r[`iva${k}` as keyof Importes] += signo * iva
  }
  r.noGravado = signo * n(x.DOC_NOGRAV)
  r.percepcion = signo * n(x.DOC_PERCEP)
  r.total = signo * n(x.DOC_TOTAL_)
  for (const k of Object.keys(r) as (keyof Importes)[]) r[k] = r2(r[k])
  return r
}

/** `?libro=ventas|compras&periodo=AAAAMM`. */
export function libroIva(d: Deps, query: URLSearchParams) {
  const libro = query.get('libro') === 'compras' ? 'compras' : 'ventas'
  const periodo = query.get('periodo') ?? ''
  if (!/^\d{6}$/.test(periodo)) throw new HttpError(400, 'Período inválido (AAAAMM)')
  const lado = libro === 'compras' ? 'P' : 'C'
  const tipos = d.sistema.tipos()
  const clientes = d.sistema.clientesPorCodigo()
  const proveedores = d.sistema.proveedores()

  const comprobantes = d.sistema.documentosDelPeriodo(periodo)
    .filter((x) => x.DOC_CLIPRO === lado && tipos.get(String(x.DOC_TIPDOC))?.TD_PERIVA === 'S')
    .sort((a, b) => String(a.DOC_FECEMI).localeCompare(String(b.DOC_FECEMI)) || String(a.DOC_NRODOC).localeCompare(String(b.DOC_NRODOC)))
    .map((x) => {
      const t = tipos.get(String(x.DOC_TIPDOC))
      const cuenta = String(x.DOC_CUENTA)
      const titular = lado === 'P' ? proveedores.get(cuenta) : clientes.get(cuenta)
      return {
        clave: String(x.DOC_CLAVE_),
        fecha: String(x.DOC_FECEMI),
        tipo: String(x.DOC_TIPDOC),
        numero: numeroVisible(x.DOC_NRODOC),
        nombre: String((lado === 'P' ? titular?.PR_NOMBRE : titular?.CLI_NOMBRE) ?? '').trim(),
        cuit: String((lado === 'P' ? titular?.PR_CUIT__ : titular?.CLI_CUIT__ || titular?.CLI_DNI_) ?? '').trim(),
        ...importes(x, t?.TD_IMP_DH === 'H' ? -1 : 1),
      }
    })

  const total = cero()
  for (const c of comprobantes) for (const k of Object.keys(total) as (keyof Importes)[]) total[k] = r2(total[k] + c[k])
  return { libro, periodo, total, comprobantes }
}
