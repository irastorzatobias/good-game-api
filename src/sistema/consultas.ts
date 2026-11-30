// Lecturas del sistema con la forma del contrato: filas con los nombres de campo del DBF.
import type { Fila } from '../dbf/tabla.ts'
import type { NombreTabla, Sistema } from './sistema.ts'

/** Códigos compuestos del sistema: sucursal '1' + número alineado a la derecha (CLI_CODIGO, DCC_ARTICU, OM_ARTICUL). */
export const cod = (n: string | number) => '1' + String(n).padStart(6)
const soloDigitos = (s: unknown) => String(s ?? '').replace(/\D/g, '')
/** Con qué números puede entrar un cliente: su DNI, su CUIT y el DNI dentro de un CUIT de 11 dígitos. */
export function numerosDeAcceso(c: Fila) {
  const cuit = soloDigitos(c.CLI_CUIT__)
  return [...new Set([soloDigitos(c.CLI_DNI_), cuit, cuit.length === 11 ? cuit.slice(2, 10) : ''])].filter(Boolean)
}
export const plano = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()

/** Un artículo se vende (en la app y en una NV desde el panel) si está activo, tiene precio de lista y hay stock. */
export const aLaVenta = (a: Fila) => a.AR_ACTIVO === 'S' && (a.AR_LIS1 as number) > 0 && (a.AR_CANT as number) > 0

export class Consultas {
  private readonly s: Sistema
  private readonly sucursal: string

  constructor(sistema: Sistema, sucursal: string) {
    this.s = sistema
    this.sucursal = sucursal
  }

  /** Las tablas del sistema, para las lecturas que se arman en otro lado (dominio/escritura/lecturas.ts). */
  get tablas(): Sistema {
    return this.s
  }

  /** Ver Sistema.fijo: `f` trabaja sobre una foto del sistema. */
  fijo<T>(f: () => T): T {
    return this.s.fijo(f)
  }
  /** Ver Sistema.porFoto. */
  porFoto<T>(clave: string, calcular: () => T): T {
    return this.s.porFoto(clave, calcular)
  }

  /**
   * Filas de `tabla` cuyo `campo` (crudo) vale `valor`, por índice: no recorre la tabla. El índice se arma una vez por
   * versión del archivo. `filtro` mira valores crudos antes de decodificar el registro.
   */
  private filasPor(tabla: NombreTabla, campo: string, valor: string, filtro?: (crudo: (campo: string) => string) => boolean): Fila[] {
    const { t, idx } = this.s.derivado(tabla, 'indice:' + campo, (t) => ({ t, idx: t.indice(campo) }))
    const nums = idx.get(valor) ?? []
    return (filtro ? nums.filter((i) => filtro((c) => t.crudo(i, c))) : nums).map((i) => t.fila(i))
  }

  // ---- Catálogo

  cotizacion() {
    return this.s.derivado('dolar_cotiz', 'ultima', (t) => {
      let ultima: Fila | undefined
      for (const f of t.filas())
        if (!ultima || `${f.DC_FECHA_}${f.DC_HORA__}` >= `${ultima.DC_FECHA_}${ultima.DC_HORA__}`) ultima = f
      if (!ultima) throw new Error('dolar_cotiz está vacía')
      return ultima
    })
  }

  tipos() {
    return this.s.derivado('tipodocu', 'porCodigo', (t) => new Map([...t.filas()].map((f) => [f.TD_CODIGO as string, f])))
  }

  /** Artículos de la sucursal, por AR_CODI. */
  articulos() {
    return this.s.derivado('articulo', 'sucursal', (t) =>
      new Map([...t.filas((c) => c('AR_SUCU') === this.sucursal)].map((f) => [f.AR_CODI as string, f])))
  }
  /** Por código compuesto (DCC_ARTICU, OM_ARTICUL). */
  articuloDe(compuesto: string) {
    return this.articulos().get(compuesto.slice(1).trim())
  }
  /** Lo que el cliente puede comprar: activo, con precio y con stock en la sucursal. */
  articulosVenta() {
    return [...this.articulos().values()].filter(aLaVenta)
  }
  /** Solo los rubros que tienen algo a la venta. */
  rubros() {
    const conVenta = new Set(this.articulosVenta().map((a) => a.AR_RUBR))
    return [...this.s.tabla('rubros').filas()].filter((r) => conVenta.has(r.RU_CODIGO))
  }

  // ---- Clientes

  private clientes() {
    return this.s.derivado('clientes', 'porCodigo', (t) => new Map([...t.filas()].map((f) => [f.CLI_CODIGO as string, f])))
  }
  cliente(codigo: string) {
    return this.clientes().get(codigo)
  }
  /**
   * Para el admin: sin texto, todos; por DNI/CUIT o número de cliente si son dígitos; si no, por nombre o fantasía
   * (todas las palabras). Los activos primero y por nombre.
   */
  buscarClientes(texto: string) {
    const digitos = soloDigitos(texto)
    let r: Fila[]
    if (!texto.trim()) r = [...this.clientes().values()]
    else if (digitos && digitos.length === texto.replace(/[\s.-]/g, '').length) {
      const porCodigo = this.cliente(cod(Number(digitos)))
      r = [...new Set([...(porCodigo ? [porCodigo] : []), ...this.clientesPorDni(digitos)])]
    } else {
      const palabras = plano(texto).split(/\s+/).filter(Boolean)
      if (!palabras.length) return []
      r = [...this.clientes().values()].filter((c) => {
        const t = `${plano(c.CLI_NOMBRE)} ${plano(c.CLI_FANTAS)}`
        return palabras.every((p) => t.includes(p))
      })
    }
    return r.sort((a, b) => Number(b.CLI_ACTIVO) - Number(a.CLI_ACTIVO) || String(a.CLI_NOMBRE).localeCompare(String(b.CLI_NOMBRE), 'es'))
  }
  /** El DNI puede estar en CLI_DNI_, en CLI_CUIT__ (casi siempre ahí) o dentro de un CUIT de 11 dígitos. Los activos primero. */
  clientesPorDni(dni: string) {
    const porDni = this.s.derivado('clientes', 'porDni', () => {
      const m = new Map<string, Fila[]>()
      for (const c of this.clientes().values()) for (const k of numerosDeAcceso(c)) m.set(k, [...(m.get(k) ?? []), c])
      for (const l of m.values()) l.sort((a, b) => Number(b.CLI_ACTIVO) - Number(a.CLI_ACTIVO))
      return m
    })
    return porDni.get(soloDigitos(dni)) ?? []
  }

  // ---- Comprobantes

  /** Comprobantes de un cliente, sin anulados. */
  documentosDe(cuenta: string) {
    return this.documentosDeCuenta('C', cuenta)
  }
  /** Comprobantes de clientes de ciertos tipos desde una fecha (para el ranking). */
  documentosDesde(desde: string, tipos: string[]) {
    const d = desde.replaceAll('-', '')
    return this.s.derivado('docum', `desde:${d}:${tipos.join(',')}`, (t) => [...t.filas((c) =>
      c('DOC_FECEMI') >= d && c('DOC_CLIPRO') === 'C' && c('DOC_ANULED') !== 'T' && tipos.includes(c('DOC_TIPDOC')))])
  }
  /**
   * Renglones (doccuer) de varios comprobantes, con la descripción del artículo. Un renglón de texto libre (TEXTO_)
   * lleva la suya en doctexto, por número de renglón.
   */
  renglones(claves: string[]) {
    const porClave = new Map<string, Fila[]>()
    for (const k of new Set(claves)) {
      const rs = this.filasPor('doccuer', 'DCC_CLAVE_', k)
      if (!rs.length) continue
      // Los comprobantes viejos lo escriben con la sucursal adelante ("1TEXTO_").
      const esTexto = (r: Fila) => String(r.DCC_ARTICU).endsWith('TEXTO_')
      const textos = rs.some(esTexto)
        ? new Map(this.filasPor('doctexto', 'DT_CLAVE__', k).map((t) => [Number(t.DT_RENGLON), String(t.DT_DESCRIP)]))
        : undefined
      porClave.set(k, rs.map((r, i) => ({
        ...r, AR_DESC: esTexto(r) ? (textos?.get(i + 1) ?? '') : (this.articuloDe(r.DCC_ARTICU as string)?.AR_DESC ?? ''),
      })))
    }
    return porClave
  }
  /**
   * Comprobantes (de clientes y de proveedores) emitidos entre dos fechas AAAA-MM-DD, inclusive, del más nuevo al más
   * viejo. Recorre un índice por fecha que se arma una vez por versión de docum; `filtro` mira valores crudos.
   */
  documentosEntre(desde: string, hasta: string, filtro?: (crudo: (campo: string) => string) => boolean): Fila[] {
    const { t, orden } = this.s.derivado('docum', 'porFecha', (t) => {
      const orden: { i: number; f: string }[] = []
      for (let i = 0; i < t.cantidad; i++) if (!t.borrado(i)) orden.push({ i, f: t.crudo(i, 'DOC_FECEMI') })
      return { t, orden: orden.sort((a, b) => (a.f === b.f ? b.i - a.i : a.f < b.f ? 1 : -1)) }
    })
    const d = desde.replaceAll('-', '')
    const h = hasta.replaceAll('-', '')
    const r: Fila[] = []
    for (const { i, f } of orden) {
      if (f > h) continue
      if (f < d) break
      if (!filtro || filtro((c) => t.crudo(i, c))) r.push(t.fila(i))
    }
    return r
  }
  /** Comprobantes de una cuenta de cliente (C) o de proveedor (P), sin anulados. */
  documentosDeCuenta(lado: 'C' | 'P', cuenta: string) {
    return this.filasPor('docum', 'DOC_CUENTA', cuenta, (c) => c('DOC_CLIPRO') === lado && c('DOC_ANULED') !== 'T')
  }
  /** Comprobantes imputados a un período de IVA (DOC_PERIOD, AAAAMM), sin anulados. */
  documentosDelPeriodo(periodo: string) {
    return this.filasPor('docum', 'DOC_PERIOD', periodo, (c) => c('DOC_ANULED') !== 'T')
  }
  /** Un comprobante por su clave interna (DOC_CLAVE_), con o sin anular. */
  documentoPorClave(clave: string) {
    return this.filasPor('docum', 'DOC_CLAVE_', clave)[0]
  }
  /** Proveedores por su cuenta en docum (PR_SUCURS + Str(PR_CODIGO, 6), "1     7"). */
  proveedores() {
    return this.s.derivado('proveedo', 'porCuenta', (t) =>
      new Map([...t.filas()].map((p) => [`${p.PR_SUCURS}${String(p.PR_CODIGO).padStart(6)}`, p])))
  }
  /** Todos los clientes por código (para ponerle nombre a una lista de comprobantes). */
  clientesPorCodigo() {
    return this.clientes()
  }

  /** Todos los rubros por código (RU_CODIGO), tengan o no algo a la venta. */
  rubrosPorCodigo() {
    return this.s.derivado('rubros', 'porCodigo', (t) => new Map([...t.filas()].map((r) => [String(r.RU_CODIGO), String(r.RU_DESCRI ?? '').trim()])))
  }
  /** Renglones de comprobantes de un artículo, por su código compuesto (DCC_ARTICU, "1    11"). */
  renglonesDeArticulo(compuesto: string) {
    return this.filasPor('doccuer', 'DCC_ARTICU', compuesto)
  }
  /** Ajustes de stock de un artículo (ajustock), anulados incluidos. */
  ajustesDeArticulo(compuesto: string) {
    return [...this.s.tabla('ajustock').filas((c) => c('AS_ARTICUL') === compuesto)]
  }

  // ---- Caja

  /** Movimientos de caja entre dos fechas AAAA-MM-DD, inclusive, en el orden en que se cargaron. */
  movimientosCaja(desde: string, hasta: string) {
    const d = desde.replaceAll('-', '')
    const h = hasta.replaceAll('-', '')
    return [...this.s.tabla('caja').filas((c) => c('CAJ_FECHA_') >= d && c('CAJ_FECHA_') <= h)]
  }
  /** Conceptos de caja (cod_caja) por número. */
  conceptosCaja() {
    return this.s.derivado('cod_caja', 'porNumero', (t) => new Map([...t.filas()].map((f) => [Number(f.COD_NUMERO), f])))
  }

  /** DOC_CLAVE_ de los comprobantes que cobraron una orden de servicio. */
  clavesDeServicio() {
    return this.s.derivado('ord_fact', 'claves', (t) => new Set([...t.filas()].map((f) => f.OF_CODIGO as string)))
  }

  // ---- Servicio técnico

  ordenesDe(cliente: string) {
    return this.filasPor('ord_repa', 'OR_CLIENTE', cliente)
  }
  /** Equipo, tipo, técnico, estado, comprobante y materiales de una orden. */
  detalleOrden(o: Fila) {
    const numero = o.OR_NUMERO_ as string
    const eq = this.filasPor('equipos', 'EQ_NUMERO_', String(o.OR_EQUIPO_))[0]
    const buscar = (t: 'producto' | 'tecnicos' | 'ord_status', campo: string, valor: unknown, dev: string) =>
      [...this.s.tabla(t).filas()].find((f) => String(f[campo]) === String(valor))?.[dev] ?? ''
    return {
      ...o,
      ...eq,
      PR_DESCRI: buscar('producto', 'PR_CODIGO', eq?.EQ_PRODUCT, 'PR_DESCRI'),
      TEC_NOMBRE: buscar('tecnicos', 'TEC_CODIGO', o.OR_TECNICO, 'TEC_NOMBRE'),
      OS_DESCRI: buscar('ord_status', 'OS_CODIGO', o.OR_ESTADO_, 'OS_DESCRI'),
      OF_CODIGO: this.filasPor('ord_fact', 'OF_ORDEN_', numero)[0]?.OF_CODIGO ?? '',
      materiales: this.filasPor('or_mater', 'OM_NUMERO_', numero)
        .map((m) => ({ ...m, AR_DESC: this.articuloDe(m.OM_ARTICUL as string)?.AR_DESC ?? '' })),
    }
  }
}
