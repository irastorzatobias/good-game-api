// Lo que la API lee del sistema para validar y completar una escritura: maestros (artículos, proveedores, bancos...),
// lo pendiente de una cuenta, los cheques en cartera y el estado de la caja. Lee la carpeta en la que escribe.

import type { Fila } from '../../dbf/tabla.ts'
import { plano } from '../../sistema/consultas.ts'
import type { Sistema } from '../../sistema/sistema.ts'

/** Un comprobante con saldo en una cuenta corriente, como lo lista sistema.exe para cobrarlo o pagarlo. */
export type Pendiente = {
  tipo: string
  numero: string
  fecha: string
  vencimiento: string | null
  total: number
  pagado: number
  /** Lo que falta cancelar, con signo: negativo si el comprobante resta (notas de crédito). */
  saldo: number
  /** Neto gravado del comprobante (DOC_NETO_1 + DOC_NETO_2). */
  neto: number
  /** El comprobante resta del saldo (TD_IMP_DH "H"). */
  haber: boolean
}

const r2 = (n: number) => Math.round(n * 100) / 100

/** La cuenta de un proveedor en docum: PR_SUCURS + Str(PR_CODIGO, 6) ("1     7"). */
export const cuentaProveedor = (p: Fila) => `${p.PR_SUCURS}${String(p.PR_CODIGO).padStart(6)}`

export class Lecturas {
  private readonly s: Sistema
  constructor(sistema: Sistema) {
    this.s = sistema
  }

  private una(tabla: string, filtro: (c: (campo: string) => string) => boolean): Fila | undefined {
    for (const f of this.s.tabla(tabla).filas(filtro)) return f
    return undefined
  }
  private todas(tabla: string, filtro?: (c: (campo: string) => string) => boolean): Fila[] {
    return [...this.s.tabla(tabla).filas(filtro)]
  }

  // ---- Maestros

  /** Artículo por sucursal y código (AR_CODI). */
  articulo(sucursal: string, codigo: string) {
    const c = codigo.trim()
    return this.una('articulo', (f) => f('AR_SUCU') === sucursal && f('AR_CODI') === c)
  }
  /** Cliente por CLI_CODIGO tal cual ("1 20758"). */
  cliente(codigo: string) {
    return this.una('clientes', (f) => f('CLI_CODIGO') === codigo.trim())
  }
  /** Proveedor por su cuenta en docum (PR_SUCURS + Str(PR_CODIGO, 6), "1     7"). */
  proveedor(cuenta: string) {
    const suc = cuenta.slice(0, 1)
    const n = String(Number(cuenta.slice(1)))
    return this.una('proveedo', (f) => f('PR_SUCURS') === suc && f('PR_CODIGO') === n)
  }
  proveedores(): (Fila & { cuenta: string })[] {
    return this.todas('proveedo').map((p) => ({ ...p, cuenta: cuentaProveedor(p) }))
  }
  /** Localidad (pueblos) con el nombre de su provincia (provinc). */
  localidad(codigo: number) {
    const p = this.una('pueblos', (f) => f('PB_CODI') === String(codigo))
    if (!p) return undefined
    const prov = this.una('provinc', (f) => f('PC_LETR') === String(p.PB_PROV))
    return { codigo, nombre: String(p.PB_LOCA), provincia: String(prov?.PC_NOMB ?? ''), postal: String(p.PB_POST), caracteristica: String(p.PB_CARA) }
  }
  localidades() {
    return this.todas('pueblos', (f) => f('PB_LOCA') !== '')
  }
  /** Conceptos de caja (COD_CAJA): número, descripción e ingreso/egreso. */
  conceptoCaja(numero: number) {
    return this.una('cod_caja', (f) => f('COD_NUMERO') === String(numero))
  }
  conceptosCaja() {
    return this.todas('cod_caja')
  }
  gasto(codigo: number) {
    return this.una('gastos', (f) => f('GA_CODIGO') === String(codigo))
  }
  gastos() {
    return this.todas('gastos')
  }
  tarjeta(codigo: number) {
    return this.una('tarjetas', (f) => f('TAR_CODI') === String(codigo))
  }
  tarjetas() {
    return this.todas('tarjetas')
  }
  banco(codigo: string) {
    return this.una('bancos', (f) => f('BA_CODIGO') === codigo.trim())
  }
  bancos() {
    return this.todas('bancos', (f) => f('BA_DISABLE') !== 'T')
  }
  /** Artículos de la sucursal (activos o no: un ajuste puede ser de uno sin venta) que contienen todas las palabras. */
  buscarArticulos(sucursal: string, texto: string, max = 40) {
    const palabras = plano(texto).split(/\s+/).filter(Boolean)
    if (!palabras.length) return []
    const r: Fila[] = []
    for (const a of this.s.tabla('articulo').filas((f) => f('AR_SUCU') === sucursal)) {
      const t = `${a.AR_CODI} ${plano(a.AR_DESC)} ${plano(a.AR_INTERNO)}`
      if (palabras.every((p) => t.includes(p))) r.push(a)
      if (r.length >= max) break
    }
    return r
  }
  productos() {
    return this.todas('producto')
  }
  tecnicos() {
    return this.todas('tecnicos')
  }
  equiposDe(cliente: string) {
    return this.todas('equipos', (f) => f('EQ_CLIENTE') === cliente.trim())
  }
  producto(codigo: string) {
    return this.una('producto', (f) => f('PR_CODIGO') === codigo.trim())
  }
  tecnico(codigo: number) {
    return this.una('tecnicos', (f) => f('TEC_CODIGO') === String(codigo))
  }
  equipo(numero: string) {
    return this.una('equipos', (f) => f('EQ_NUMERO_') === numero.trim())
  }
  orden(numero: string) {
    return this.una('ord_repa', (f) => f('OR_NUMERO_') === numero.trim())
  }
  ultimaCotizacion() {
    let ultima: Fila | undefined
    for (const f of this.s.tabla('dolar_cotiz').filas())
      if (!ultima || `${f.DC_FECHA_}${f.DC_HORA__}` >= `${ultima.DC_FECHA_}${ultima.DC_HORA__}`) ultima = f
    return ultima
  }

  // ---- Cuenta corriente

  /**
   * Comprobantes con saldo de una cuenta ("C" cliente, "P" proveedor), como los lista sistema.exe para cobrar o pagar:
   * sin pagar ni anular y de tipos que van a la cuenta corriente y generan saldo (TD_RESCTA y TD_GENSAL "S").
   */
  pendientes(clipro: 'C' | 'P', cuenta: string): Pendiente[] {
    const tipos = new Map(this.todas('tipodocu').map((t) => [String(t.TD_CODIGO), t]))
    return this.todas('docum', (f) => f('DOC_CLIPRO') === clipro && f('DOC_CUENTA') === cuenta.trim() && f('DOC_PAGADO') !== 'T' && f('DOC_ANULED') !== 'T')
      .flatMap((d) => {
        const t = tipos.get(String(d.DOC_TIPDOC))
        if (!t || t.TD_RESCTA !== 'S' || t.TD_GENSAL !== 'S') return []
        const total = d.DOC_TOTAL_ as number
        const pagado = d.DOC_HOWPAG as number
        const haber = t.TD_IMP_DH !== 'D'
        return [{
          tipo: String(d.DOC_TIPDOC), numero: String(d.DOC_NRODOC), fecha: String(d.DOC_FECEMI), vencimiento: (d.DOC_FECVTO as string | null) ?? null,
          total, pagado, saldo: r2((total - pagado) * (haber ? -1 : 1)), neto: (d.DOC_NETO_1 as number) + (d.DOC_NETO_2 as number), haber,
        }]
      })
      .sort((a, b) => a.fecha.localeCompare(b.fecha))
  }

  // ---- Cheques

  /** Cheques de terceros en cartera: no salieron (entregados o depositados) ni volvieron rechazados. */
  chequesEnCartera() {
    return this.todas('cheques', (f) => f('CH_SALID') !== 'T' && f('CH_DESTI') === '' && f('CH_FECSA') === '' && f('CH_DEVOL') !== '1')
  }
  chequeEnCartera(clave: string) {
    return this.chequesEnCartera().find((c) => String(c.CH_CLAVE_) === clave.trim())
  }

  // ---- Caja

  /**
   * Si la caja de ese día ya se cerró (sal_caja: el cierre cubre del día SC_FECHA_D al SC_FECHA_H; el día abierto no
   * tiene SC_FECHA_H). sistema.exe no deja registrar movimientos en una caja cerrada.
   */
  cajaCerrada(fecha: string) {
    const f = fecha.replaceAll('-', '')
    return !!this.una('sal_caja', (c) => c('SC_FECHA_H') !== '' && c('SC_FECHA_D') <= f && f <= c('SC_FECHA_H'))
  }
}
