// Consulta de caja, como el listado de caja de sistema.exe: los movimientos entre dos fechas con su concepto y en qué
// medio entró o salió la plata (efectivo, tarjetas, cheques, caja mayor), y los totales por concepto. Solo lee.
import { HttpError } from '../../http.ts'
import { hoy } from '../../fechas.ts'
import type { Deps } from '../deps.ts'

const FECHA = /^\d{4}-\d{2}-\d{2}$/
const r2 = (n: number) => Math.round(n * 100) / 100
const MEDIOS = { efectivo: 'CAJ_IMPORT', tarjetas: 'CAJ_TARJET', cheques: 'CAJ_CHEQUE', mayor: 'CAJ_DOLAR_' } as const
type Medio = keyof typeof MEDIOS
type PorMedio = Record<Medio, number>
const cero = (): PorMedio => ({ efectivo: 0, tarjetas: 0, cheques: 0, mayor: 0 })
const sumar = (a: PorMedio, b: PorMedio) => {
  for (const k of Object.keys(MEDIOS) as Medio[]) a[k] = r2(a[k] + b[k])
}

/**
 * `?desde=&hasta=` (por defecto hoy) y `concepto` (número de cod_caja). Los importes van con signo: positivo lo que
 * entró, negativo lo que salió. `porConcepto` suma cada concepto del período; `total`, todo.
 */
export function consultarCaja(d: Deps, query: URLSearchParams) {
  const hasta = query.get('hasta') || hoy()
  const desde = query.get('desde') || hasta
  if (!FECHA.test(desde) || !FECHA.test(hasta)) throw new HttpError(400, 'Fechas inválidas (AAAA-MM-DD)')
  const concepto = Number(query.get('concepto')) || null
  const conceptos = d.sistema.conceptosCaja()
  const nombre = (n: number) => String(conceptos.get(n)?.COD_DESCRI ?? `Concepto ${n}`).trim()

  const movimientos = d.sistema.movimientosCaja(desde, hasta)
    .filter((m) => !concepto || Number(m.CAJ_CONCEP) === concepto)
    .map((m, i) => {
      const signo = m.CAJ_INGEGR === 'E' ? -1 : 1
      const importes = Object.fromEntries((Object.entries(MEDIOS) as [Medio, string][]).map(([k, campo]) => [k, r2(signo * (Number(m[campo]) || 0))])) as PorMedio
      return {
        id: `${m.CAJ_FECHA_}:${m.CAJ_CODIGO}:${i}`,
        fecha: String(m.CAJ_FECHA_),
        concepto: Number(m.CAJ_CONCEP),
        conceptoNombre: nombre(Number(m.CAJ_CONCEP)),
        ingreso: m.CAJ_INGEGR !== 'E',
        comprobante: String(m.CAJ_OBSERV ?? '').trim(),
        detalle: String(m.CAJ_COMENT ?? '').trim(),
        /** El comprobante que lo generó (una factura, un recibo, una compra), si está en docum (un depósito no). */
        clave: d.sistema.documentoPorClave(String(m.CAJ_CLAVE_ ?? '').trim()) ? String(m.CAJ_CLAVE_).trim() : null,
        ...importes,
      }
    })
    .sort((a, b) => a.fecha.localeCompare(b.fecha))

  const total = cero()
  const conceptosDelPeriodo = new Map<number, { concepto: number; nombre: string; cantidad: number } & PorMedio>()
  for (const m of movimientos) {
    sumar(total, m)
    const c = conceptosDelPeriodo.get(m.concepto) ?? { concepto: m.concepto, nombre: m.conceptoNombre, cantidad: 0, ...cero() }
    c.cantidad++
    sumar(c, m)
    conceptosDelPeriodo.set(m.concepto, c)
  }
  return {
    desde,
    hasta,
    conceptos: [...conceptos.values()].map((c) => ({ numero: Number(c.COD_NUMERO), nombre: String(c.COD_DESCRI).trim() })),
    total,
    porConcepto: [...conceptosDelPeriodo.values()].sort((a, b) => a.concepto - b.concepto),
    movimientos,
  }
}
