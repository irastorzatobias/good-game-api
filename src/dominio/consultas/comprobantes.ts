// Consulta de comprobantes del panel, como "Consultar comprobantes" de ventas y de compras en sistema.exe: todo lo
// emitido entre dos fechas (facturas, notas de venta, presupuestos, recibos, compras...), con su cliente o proveedor.
// Solo lee: sirve en cualquier instalación, escriba o no.
import type { Fila } from '../../dbf/tabla.ts'
import { HttpError } from '../../http.ts'
import { hoy, sumarDias } from '../../fechas.ts'
import { plano } from '../../sistema/consultas.ts'
import { archivoPdf } from '../cuenta.ts'
import type { Deps } from '../deps.ts'

const PAGINA = 100
const FECHA = /^\d{4}-\d{2}-\d{2}$/

/** "X000400035283" → "X0004-00035283"; "000100001234" → "0001-00001234" (como lo imprime el sistema). */
export const numeroVisible = (n: unknown) => {
  const s = String(n ?? '')
  return /^[A-Z]/.test(s) ? `${s.slice(0, 5)}-${s.slice(5)}` : `${s.slice(0, 4)}-${s.slice(4)}`
}

/** Nombre de la cuenta de un comprobante: el cliente o el proveedor. */
function nombres(d: Deps) {
  const clientes = d.sistema.clientesPorCodigo()
  const proveedores = d.sistema.proveedores()
  return (lado: unknown, cuenta: unknown) =>
    String((lado === 'P' ? proveedores.get(String(cuenta))?.PR_NOMBRE : clientes.get(String(cuenta))?.CLI_NOMBRE) ?? '').trim()
}

/** Un comprobante como lo lista el panel. */
function fila(x: Fila, nombre: string) {
  return {
    clave: String(x.DOC_CLAVE_),
    lado: x.DOC_CLIPRO === 'P' ? 'P' : 'C',
    tipo: String(x.DOC_TIPDOC),
    numero: numeroVisible(x.DOC_NRODOC),
    fecha: String(x.DOC_FECEMI),
    cuenta: String(x.DOC_CUENTA),
    nombre,
    total: Number(x.DOC_TOTAL_) || 0,
    anulado: x.DOC_ANULED === true,
    usuario: String(x.DOC_USUARI ?? '').trim(),
    observacion: String(x.DOC_OBSERV ?? '').trim(),
  }
}
export type ComprobanteLista = ReturnType<typeof fila>

/**
 * `?desde=&hasta=` (AAAA-MM-DD; por defecto los últimos 30 días), `lado=C|P` (clientes o proveedores; sin él, los dos),
 * `tipo=FC,FE` (uno o varios), `q` (número del comprobante, o todas las palabras en el nombre del cliente o proveedor),
 * `anulados=no` para sacarlos, `inicio` (cuántos ya se mostraron). `importe` suma los no anulados cuando se pidieron
 * tipos (el panel los agrupa del mismo signo: FC+FE, NC+CE); sin tipo mezclaría ventas con cobros y no se suma.
 */
export function consultarComprobantes(d: Deps, query: URLSearchParams) {
  const hasta = query.get('hasta') || hoy()
  const desde = query.get('desde') || sumarDias(hasta, -30)
  if (!FECHA.test(desde) || !FECHA.test(hasta)) throw new HttpError(400, 'Fechas inválidas (AAAA-MM-DD)')
  const lado = query.get('lado') ?? ''
  const tipos = new Set((query.get('tipo') ?? '').split(',').map((t) => t.trim().toUpperCase()).filter(Boolean))
  const sinAnulados = query.get('anulados') === 'no'
  const inicio = Math.max(0, Math.floor(Number(query.get('inicio'))) || 0)
  const nombre = nombres(d)

  // El texto: si tiene dígitos y nada más que un número, busca en el número; si no, por nombre de la cuenta.
  const q = (query.get('q') ?? '').trim()
  const digitos = q.replace(/[\s-]/g, '')
  const porNumero = /^[A-Za-z]?\d+$/.test(digitos) ? digitos.toUpperCase() : ''
  const palabras = porNumero ? [] : plano(q).split(/\s+/).filter(Boolean)

  const docs = d.sistema.documentosEntre(desde, hasta, (c) =>
    (!lado || c('DOC_CLIPRO') === lado) &&
    (!tipos.size || tipos.has(c('DOC_TIPDOC'))) &&
    (!sinAnulados || c('DOC_ANULED') !== 'T') &&
    (!porNumero || c('DOC_NRODOC').includes(porNumero.replace(/^0+/, '')) || c('DOC_CUENTA').replace(/\s+/g, ' ').endsWith(' ' + porNumero)) &&
    (!palabras.length || palabras.every((p) => plano(nombre(c('DOC_CLIPRO'), c('DOC_CUENTA'))).includes(p))))

  const vigentes = docs.filter((x) => x.DOC_ANULED !== true)
  return {
    desde,
    hasta,
    total: docs.length,
    importe: tipos.size ? Math.round(vigentes.reduce((s, x) => s + (Number(x.DOC_TOTAL_) || 0), 0) * 100) / 100 : null,
    comprobantes: docs.slice(inicio, inicio + PAGINA).map((x) => fila(x, nombre(x.DOC_CLIPRO, x.DOC_CUENTA))),
  }
}

/** Un comprobante con sus renglones, la descripción de su tipo y si el sistema guardó el PDF original. */
export function comprobanteDelSistema(d: Deps, clave: string) {
  const x = d.sistema.documentoPorClave(clave)
  if (!x) throw new HttpError(404, 'Comprobante inexistente')
  const tipo = d.sistema.tipos().get(String(x.DOC_TIPDOC))
  const renglones = (d.sistema.renglones([clave]).get(clave) ?? []).map((r) => ({
    articulo: String(r.DCC_ARTICU).endsWith('TEXTO_') ? '' : String(r.DCC_ARTICU).slice(1).trim(),
    descripcion: String(r.AR_DESC ?? '').trim(),
    cantidad: Number(r.DCC_CANTID) || 0,
    precio: Number(r.DCC_PRECIO) || 0,
    bonificacion: Number(r.DCC_BONIFI) || 0,
  }))
  return {
    ...fila(x, nombres(d)(x.DOC_CLIPRO, x.DOC_CUENTA)),
    tipoNombre: String(tipo?.TD_NOMBRE ?? '').trim(),
    vencimiento: x.DOC_FECVTO && x.DOC_FECVTO !== x.DOC_FECEMI ? String(x.DOC_FECVTO) : null,
    neto: Math.round(((Number(x.DOC_NETO_1) || 0) + (Number(x.DOC_NETO_2) || 0)) * 100) / 100,
    iva: Math.round(((Number(x.DOC_IVAINS) || 0) + (Number(x.DOC_IVAIN2) || 0) + (Number(x.DOC_IVARNI) || 0) + (Number(x.DOC_IVARN2) || 0)) * 100) / 100,
    percepcion: Number(x.DOC_PERCEP) || 0,
    dolar: Number(x.DOC_DOLAR_) || null,
    pagado: x.DOC_PAGADO === true,
    cae: String(x.DOC_NROCAE ?? '').trim() || null,
    notaDeVenta: String(x.DOC_NOTVTA ?? '').trim() ? numeroVisible(x.DOC_NOTVTA) : null,
    pdf: !!archivoPdf(d, x),
    renglones,
  }
}

