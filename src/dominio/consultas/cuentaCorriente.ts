// Cuenta corriente de un cliente o de un proveedor, como el resumen de cuenta de sistema.exe: el saldo que traía a una
// fecha y cada comprobante que lo mueve (facturas, notas de crédito y débito, recibos, saldos anteriores) con el saldo
// que va quedando. Solo cuentan los tipos que generan saldo (TD_GENSAL "S"); los anulados no.
import { HttpError } from '../../http.ts'
import { hoy, sumarDias } from '../../fechas.ts'
import type { Deps } from '../deps.ts'
import { numeroVisible } from './comprobantes.ts'

const FECHA = /^\d{4}-\d{2}-\d{2}$/
const r2 = (n: number) => Math.round(n * 100) / 100

/**
 * `?lado=C|P&cuenta=&desde=` (por defecto, un año atrás). El saldo es lo que la cuenta debe: positivo, el cliente le
 * debe al local; en un proveedor, el local le debe al proveedor.
 */
export function cuentaCorriente(d: Deps, query: URLSearchParams) {
  const lado = query.get('lado') === 'P' ? 'P' : 'C'
  const cuenta = query.get('cuenta') ?? ''
  const desde = query.get('desde') || sumarDias(hoy(), -365)
  if (!FECHA.test(desde)) throw new HttpError(400, 'Fecha inválida (AAAA-MM-DD)')
  const titular = lado === 'P' ? d.sistema.proveedores().get(cuenta) : d.sistema.cliente(cuenta)
  if (!titular) throw new HttpError(404, lado === 'P' ? 'Ese proveedor no está en el sistema' : 'Ese cliente no está en el sistema')

  const tipos = d.sistema.tipos()
  const docs = d.sistema.documentosDeCuenta(lado, cuenta)
    .map((x) => ({ x, t: tipos.get(String(x.DOC_TIPDOC)) }))
    .filter(({ t }) => t?.TD_GENSAL === 'S')
    .map(({ x, t }) => ({ x, importe: (t!.TD_IMP_DH === 'H' ? -1 : 1) * (Number(x.DOC_TOTAL_) || 0) }))
    .sort((a, b) => String(a.x.DOC_FECEMI).localeCompare(String(b.x.DOC_FECEMI)) || String(a.x.DOC_CLAVE_).localeCompare(String(b.x.DOC_CLAVE_)))

  const antes = docs.filter(({ x }) => String(x.DOC_FECEMI) < desde)
  const saldoAnterior = r2(antes.reduce((s, m) => s + m.importe, 0))
  let saldo = saldoAnterior
  const movimientos = docs.slice(antes.length).map(({ x, importe }) => {
    saldo = r2(saldo + importe)
    return {
      clave: String(x.DOC_CLAVE_),
      fecha: String(x.DOC_FECEMI),
      vencimiento: x.DOC_FECVTO && x.DOC_FECVTO !== x.DOC_FECEMI && importe > 0 ? String(x.DOC_FECVTO) : null,
      tipo: String(x.DOC_TIPDOC),
      numero: numeroVisible(x.DOC_NRODOC),
      observacion: String(x.DOC_OBSERV ?? '').trim(),
      debe: importe > 0 ? r2(importe) : 0,
      haber: importe < 0 ? r2(-importe) : 0,
      saldo,
    }
  })
  return {
    lado,
    cuenta,
    nombre: String((lado === 'P' ? titular.PR_NOMBRE : titular.CLI_NOMBRE) ?? '').trim(),
    limiteCredito: lado === 'C' ? Number(titular.CLI_L_CRED) || 0 : null,
    desde,
    saldoAnterior,
    saldo,
    movimientos,
  }
}
