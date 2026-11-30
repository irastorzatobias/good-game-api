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

/** Un modelo de equipo del servicio técnico (ver Lecturas.modelos). */
export type Modelo = { codigo: string; nombre: string; tipo: string; marca: string }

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
  /** Los clientes de esos códigos, en una sola pasada. */
  clientes(codigos: Set<string>) {
    return new Map(this.todas('clientes', (f) => codigos.has(f('CLI_CODIGO'))).map((c) => [String(c.CLI_CODIGO), c]))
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
  /** Rubros, subrubros y sub-subrubros de los artículos (los códigos son números; en el artículo, Str(n, 3)). */
  rubros() {
    return this.todas('rubros')
  }
  subrubros() {
    return this.todas('subrubro')
  }
  subsubrubros() {
    return this.todas('subsubr', (f) => f('DELETED') !== 'T')
  }
  /** Artículos de la sucursal con datos que cumplen `filtro`. */
  articulosDe(sucursal: string, filtro: (a: Fila) => boolean) {
    return this.todas('articulo', (f) => f('AR_SUCU') === sucursal && f('AR_DESC') !== '').filter(filtro)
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
  /**
   * Los equipos que conoce el servicio técnico, como los elige sistema.exe (el artículo y después su marca): cada
   * fila de PRODMARC es un modelo, y su PR_CODART es lo que va en EQUIPOS.EQ_PRODUCT. La descripción sale de
   * PRODITEM, el tipo de PRODUCTO y la marca de MARCAS.
   */
  modelos(): Modelo[] {
    const item = new Map(this.todas('proditem').map((p) => [String(p.PI_CODIGO), String(p.PI_DESCRI)]))
    const tipo = new Map(this.todas('producto').map((p) => [String(p.PR_CODIGO), String(p.PR_DESCRI)]))
    const marca = new Map(this.todas('marcas').map((m) => [String(m.MA_CODIGO), String(m.MA_NOMBRE)]))
    return this.todas('prodmarc').flatMap((m) => {
      const nombre = item.get(String(m.PR_CODITM))
      return nombre ? [{ codigo: String(m.PR_CODART), nombre, tipo: tipo.get(String(m.PR_CODPRO)) ?? '', marca: marca.get(String(m.PR_CODMAR)) ?? '' }] : []
    })
  }
  tecnicos() {
    return this.todas('tecnicos')
  }
  equiposDe(cliente: string) {
    return this.todas('equipos', (f) => f('EQ_CLIENTE') === cliente.trim())
  }
  modelo(codigo: string) {
    return this.modelos().find((m) => m.codigo === codigo.trim())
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
  /** Órdenes en esos estados (OR_ESTADO_), o todas sin estados. */
  ordenes(estados?: string[]) {
    return this.todas('ord_repa', estados ? (f) => estados.includes(f('OR_ESTADO_')) : undefined)
  }
  /** Órdenes que cumplen un filtro sobre valores crudos (fechas AAAAMMDD). */
  ordenesDonde(filtro: (c: (campo: string) => string) => boolean) {
    return this.todas('ord_repa', filtro)
  }
  /** Estados de las órdenes (ord_status): DD en depósito, XX en reparación, RR reparada, EE entregada, AA anulada. */
  estadosOrden() {
    return this.todas('ord_status')
  }
  /** Nombre de cada cliente pedido (CLI_CODIGO → CLI_NOMBRE), en una sola pasada por la tabla. */
  nombresDeClientes(codigos: Set<string>) {
    return new Map(this.todas('clientes', (f) => codigos.has(f('CLI_CODIGO'))).map((c) => [String(c.CLI_CODIGO), String(c.CLI_NOMBRE)]))
  }
  /** Equipos pedidos por número, en una sola pasada. */
  equiposPorNumero(numeros: Set<string>) {
    return new Map(this.todas('equipos', (f) => numeros.has(f('EQ_NUMERO_'))).map((e) => [String(e.EQ_NUMERO_).trim(), e]))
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

  // ---- Cupones de tarjeta

  /** Cupones de tarjeta en cartera: todavía no se depositaron (sin destino ni fecha de salida). */
  cuponesEnCartera() {
    return this.todas('mov_tarj', (f) => f('CP_DESTIN') === '' && f('CP_FECSAL') === '')
  }

  /** Un comprobante de un proveedor por tipo y número (para no cargar dos veces el mismo). */
  comprobanteProveedor(cuenta: string, tipo: string, numero: string) {
    return this.una('docum', (f) => f('DOC_CLIPRO') === 'P' && f('DOC_CUENTA') === cuenta && f('DOC_TIPDOC') === tipo && f('DOC_NRODOC') === numero && f('DOC_ANULED') !== 'T')
  }

  // ---- Caja

  /** La última caja cerrada y la abierta (SC_CERRADA "1"), si hay. */
  cajas() {
    let cerrada: Fila | undefined
    let abierta: Fila | undefined
    for (const f of this.s.tabla('sal_caja').filas()) {
      if (f.SC_CERRADA === '1' && !f.SC_FECHA_H) {
        if (!abierta || (f.SC_NUM_CAJ as number) > (abierta.SC_NUM_CAJ as number)) abierta = f
      } else if (f.SC_FECHA_H && (!cerrada || (f.SC_NUM_CAJ as number) > (cerrada.SC_NUM_CAJ as number))) cerrada = f
    }
    return { cerrada, abierta }
  }
  /** Movimientos de caja después de `desde` y hasta `hasta` (AAAA-MM-DD, inclusive). */
  movimientosCaja(desde: string, hasta: string) {
    const d = desde.replaceAll('-', '')
    const h = hasta.replaceAll('-', '')
    return this.todas('caja', (f) => f('CAJ_FECHA_') > d && f('CAJ_FECHA_') <= h)
  }
  /**
   * Si la caja de ese día ya se cerró (sal_caja: el cierre cubre del día SC_FECHA_D al SC_FECHA_H; el día abierto no
   * tiene SC_FECHA_H). sistema.exe no deja registrar movimientos en una caja cerrada.
   */
  cajaCerrada(fecha: string) {
    const f = fecha.replaceAll('-', '')
    return !!this.una('sal_caja', (c) => c('SC_FECHA_H') !== '' && c('SC_FECHA_D') <= f && f <= c('SC_FECHA_H'))
  }

  // ---- Anulaciones

  /** Notas de venta que se pueden anular: sin anular, sin facturar ni cobrar (DOC_PAGADO .F.), desde `desde`. */
  notasDeVentaAnulables(desde: string) {
    const d = desde.replaceAll('-', '')
    return this.todas('docum', (f) => f('DOC_TIPDOC') === 'NV' && f('DOC_FECEMI') >= d && f('DOC_PAGADO') !== 'T' && f('DOC_ANULED') !== 'T')
  }
  notaDeVenta(numero: string) {
    return this.una('docum', (f) => f('DOC_TIPDOC') === 'NV' && f('DOC_NRODOC') === numero.trim())
  }
  /** Ajustes de stock desde `desde`, anulados o no. */
  ajustesStock(desde: string) {
    const d = desde.replaceAll('-', '')
    return this.todas('ajustock', (f) => f('AS_FECHA__') >= d)
  }
  ajusteStock(numero: string) {
    return this.una('ajustock', (f) => f('AS_NUMERO_') === numero.trim())
  }
}
