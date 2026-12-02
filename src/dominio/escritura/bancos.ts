// Depósitos bancarios en el sistema: cupones de tarjeta o cheques de terceros en cartera, o efectivo de la caja del día
// o de la caja mayor, a un banco del local.

import { planDeposito, type ValoresDeposito } from '../../acciones/deposito.ts'
import { CLAVE_DOC, formatear } from '../../escritor/plan.ts'
import { hoy, sumarDias } from '../../fechas.ts'
import { HttpError } from '../../http.ts'
import type { Deps } from '../deps.ts'
import { contexto, ejecutar, fecha, numero, objeto, texto, type Contexto, lectura } from './comun.ts'

/** GET /admin/sistema/cupones-en-cartera — cupones de tarjeta que se pueden depositar. */
export function cuponesEnCartera(d: Deps, admin: string) {
  const c = lectura(d, admin)
  const tarjetas = new Map(c.leer.tarjetas().map((t) => [Number(t.TAR_CODI), String(t.TAR_TIPO)]))
  return c.leer.cuponesEnCartera().map((x) => ({
    clave: x.CP_CLAVE_, tarjeta: tarjetas.get(Number(x.CP_BANCO_)) ?? '', numero: x.CP_NUMERO, fecha: x.CP_FECHA_, importe: x.CP_IMPORT,
    concepto: x.CP_CONCEP, comprobante: x.CP_CODIGO, cuotas: x.CP_CANTCUO,
  }))
}

/** Las claves pedidas, sin repetir, todas en cartera. */
function enCartera<T>(claves: unknown, cartera: T[], clave: (x: T) => string, que: string): T[] {
  if (!Array.isArray(claves) || !claves.length || claves.some((k) => typeof k !== 'string')) throw new HttpError(400, `Faltan los ${que} a depositar`)
  if (new Set(claves).size !== claves.length) throw new HttpError(400, `Hay ${que} repetidos`)
  const porClave = new Map(cartera.map((x) => [clave(x).trim(), x]))
  return (claves as string[]).map((k) => {
    const x = porClave.get(k.trim())
    if (!x) throw new HttpError(409, `${k} no está en cartera`)
    return x
  })
}

function valores(c: Contexto, v: Record<string, unknown>): ValoresDeposito {
  const tipo = texto(v, 'tipo')
  switch (tipo) {
    case 'tarjetas': {
      const tarjetas = new Map(c.leer.tarjetas().map((t) => [Number(t.TAR_CODI), String(t.TAR_TIPO)]))
      return {
        tipo, cupones: enCartera(v.cupones, c.leer.cuponesEnCartera(), (x) => String(x.CP_CLAVE_), 'cupones').map((x) => ({
          clave: String(x.CP_CLAVE_), tarjeta: tarjetas.get(Number(x.CP_BANCO_)) ?? '', concepto: String(x.CP_CONCEP), numero: String(x.CP_NUMERO), importe: x.CP_IMPORT as number,
        })),
      }
    }
    case 'cheques':
      return {
        tipo, cheques: enCartera(v.cheques, c.leer.chequesEnCartera(), (x) => String(x.CH_CLAVE_), 'cheques').map((x) => ({
          clave: String(x.CH_CLAVE_), banco: String(x.CH_BANCO), plaza: String(x.CH_PLAZA), numero: String(x.CH_NUMER), fecha: String(x.CH_FECCH), importe: x.CH_IMPOR as number,
        })),
      }
    case 'efectivo':
    case 'mayor':
      return { tipo, importe: numero(v, 'importe') }
    default:
      throw new HttpError(400, `Tipo de valores desconocido: ${tipo} (tarjetas, cheques, efectivo, mayor)`)
  }
}

/**
 * POST /admin/sistema/depositos — body: { banco (BA_CODIGO), valores, acreditacion? (AAAA-MM-DD; el día siguiente),
 * acreditado? (lo que acredita el banco; lo depositado) }. Valores: { tipo: "tarjetas", cupones: [CP_CLAVE_] }
 * · { tipo: "cheques", cheques: [CH_CLAVE_] } · { tipo: "efectivo" | "mayor", importe }. Una boleta, un tipo de valor.
 */
export async function depositoEnSistema(d: Deps, admin: string, body: Record<string, unknown>) {
  const c = contexto(d, admin)
  const codigo = texto(body, 'banco')
  const b = c.leer.banco(codigo)
  if (!b) throw new HttpError(404, `No existe el banco ${codigo}`)
  const v = objeto(body, 'valores')
  if (!v) throw new HttpError(400, 'Faltan los valores a depositar')
  const dia = hoy()
  if (c.leer.cajaCerrada(dia)) throw new HttpError(409, 'La caja de hoy está cerrada')
  const banco = { codigo: String(b.BA_CODIGO), nombre: String(b.BA_NOMBRE) }
  const { contadores } = await ejecutar(c, () => planDeposito({
    fecha: dia, acreditacion: body.acreditacion === undefined ? sumarDias(dia, 1) : fecha(body, 'acreditacion'), banco,
    acreditado: numero(body, 'acreditado', true), valores: valores(c, v),
  }))
  return { clave: formatear(contadores.clave, CLAVE_DOC), boleta: contadores.boleta, banco: banco.nombre }
}
