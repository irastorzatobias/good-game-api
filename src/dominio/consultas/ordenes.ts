// Consulta general de órdenes de servicio, como la de sistema.exe: las ingresadas entre dos fechas, por estado y por
// técnico, con su cliente y su equipo; al abrir una, sus datos, el trabajo hecho y los materiales. Solo lee.
import type { Fila } from '../../dbf/tabla.ts'
import { HttpError } from '../../http.ts'
import { hoy, sumarDias } from '../../fechas.ts'
import { plano } from '../../sistema/consultas.ts'
import type { Deps } from '../deps.ts'
import { Lecturas } from '../escritura/lecturas.ts'
import { numeroVisible } from './comprobantes.ts'

const FECHA = /^\d{4}-\d{2}-\d{2}$/
const PAGINA = 100
const texto = (v: unknown) => String(v ?? '').trim()

/** Nombres de estados (ord_status), técnicos y modelos de equipo: lo que cada fila necesita para leerse. */
function maestros(l: Lecturas) {
  return {
    estados: new Map(l.estadosOrden().map((e) => [texto(e.OS_CODIGO), texto(e.OS_DESCRI)])),
    tecnicos: new Map(l.tecnicos().map((t) => [Number(t.TEC_CODIGO), texto(t.TEC_NOMBRE)])),
    modelos: new Map(l.modelos().map((m) => [m.codigo, m])),
  }
}

/**
 * `?desde=&hasta=` (fecha de ingreso; por defecto, los últimos 30 días), `estado` (DD, XX, RR, EE, AA; sin él, todos),
 * `tecnico` (código), `q` (número de orden, o palabras del cliente, el equipo, la serie o la falla), `inicio`.
 */
export function consultarOrdenes(d: Deps, query: URLSearchParams) {
  const hasta = query.get('hasta') || hoy()
  const desde = query.get('desde') || sumarDias(hasta, -30)
  if (!FECHA.test(desde) || !FECHA.test(hasta)) throw new HttpError(400, 'Fechas inválidas (AAAA-MM-DD)')
  const estado = query.get('estado') ?? ''
  const tecnico = query.get('tecnico') ?? ''
  const inicio = Math.max(0, Math.floor(Number(query.get('inicio'))) || 0)
  const q = texto(query.get('q'))
  const porNumero = /^\d+$/.test(q)

  const l = new Lecturas(d.sistema.tablas)
  const m = maestros(l)
  const [dd, hh] = [desde.replaceAll('-', ''), hasta.replaceAll('-', '')]
  const ordenes = porNumero
    ? l.ordenesDonde((c) => c('OR_NUMERO_').startsWith(q))
    : l.ordenesDonde((c) => c('OR_FEC_ING') >= dd && c('OR_FEC_ING') <= hh && (!estado || c('OR_ESTADO_') === estado) && (!tecnico || c('OR_TECNICO') === tecnico))
  const clientes = d.sistema.clientesPorCodigo()
  const equipos = l.equiposPorNumero(new Set(ordenes.map((o) => texto(o.OR_EQUIPO_))))
  const palabras = porNumero ? [] : plano(q).split(/\s+/).filter(Boolean)

  const filas = ordenes.map((o) => {
    const eq = equipos.get(texto(o.OR_EQUIPO_))
    const modelo = m.modelos.get(texto(eq?.EQ_PRODUCT))
    return {
      numero: texto(o.OR_NUMERO_),
      fecha: texto(o.OR_FEC_ING),
      prometida: texto(o.OR_FEC_PRO) || null,
      entregada: texto(o.OR_FEC_ENT) || null,
      estado: texto(o.OR_ESTADO_),
      estadoNombre: m.estados.get(texto(o.OR_ESTADO_)) ?? texto(o.OR_ESTADO_),
      cliente: texto(o.OR_CLIENTE),
      nombre: texto(clientes.get(texto(o.OR_CLIENTE))?.CLI_NOMBRE),
      equipo: modelo?.nombre ?? '',
      serie: texto(eq?.EQ_SERIE__),
      falla: texto(o.OR_FALLA__),
      tecnico: m.tecnicos.get(Number(o.OR_TECNICO)) ?? '',
      presupuesto: Number(o.OR_PRE_TOT) || 0,
    }
  })
    .filter((f) => !palabras.length || palabras.every((p) => plano(`${f.nombre} ${f.equipo} ${f.serie} ${f.falla}`).includes(p)))
    .sort((a, b) => Number(b.numero) - Number(a.numero))

  return {
    desde,
    hasta,
    estados: [...m.estados].filter(([k]) => k !== '**').map(([codigo, nombre]) => ({ codigo, nombre })),
    tecnicos: l.tecnicos().filter((t) => t.TEC_ACTIVO === 'S').map((t) => ({ codigo: String(t.TEC_CODIGO), nombre: texto(t.TEC_NOMBRE) })),
    total: filas.length,
    porEstado: Object.fromEntries([...new Set(filas.map((f) => f.estado))].map((e) => [e, filas.filter((f) => f.estado === e).length])),
    ordenes: filas.slice(inicio, inicio + PAGINA),
  }
}

/** Una orden con todo lo que tiene: equipo, fallas, trabajo hecho, fechas, materiales y el comprobante que la cobró. */
export function ordenDelSistema(d: Deps, numero: string) {
  const l = new Lecturas(d.sistema.tablas)
  const o = l.ordenesDonde((c) => c('OR_NUMERO_') === numero.trim())[0]
  if (!o) throw new HttpError(404, 'Esa orden no está en el sistema')
  const m = maestros(l)
  const eq = l.equiposPorNumero(new Set([texto(o.OR_EQUIPO_)])).get(texto(o.OR_EQUIPO_))
  const modelo = m.modelos.get(texto(eq?.EQ_PRODUCT))
  const detalle = d.sistema.detalleOrden(o)
  const comprobante = detalle.OF_CODIGO ? d.sistema.documentoPorClave(String(detalle.OF_CODIGO)) : undefined
  const lineas = (...campos: string[]) => campos.map((k) => texto(o[k])).filter(Boolean)
  return {
    numero: texto(o.OR_NUMERO_),
    estado: texto(o.OR_ESTADO_),
    estadoNombre: m.estados.get(texto(o.OR_ESTADO_)) ?? texto(o.OR_ESTADO_),
    cliente: texto(o.OR_CLIENTE),
    nombre: texto(d.sistema.cliente(texto(o.OR_CLIENTE))?.CLI_NOMBRE),
    equipo: modelo?.nombre ?? '',
    serie: texto(eq?.EQ_SERIE__),
    color: texto(eq?.EQ_COLOR__),
    accesorios: texto(o.OR_ACCESOR),
    falla: lineas('OR_FALLA__', 'OR_FALLA1_', 'OR_FALLA2_'),
    reparacion: lineas('OR_OBSREP1', 'OR_OBSREP2', 'OR_OBSREP3'),
    presupuestoNotas: lineas('OR_OBSPRE1', 'OR_OBSPRE2', 'OR_OBSPRE3', 'OR_OBSPRE4'),
    observacion: texto(o.OR_OBSERVA),
    tecnico: m.tecnicos.get(Number(o.OR_TECNICO)) ?? '',
    presupuesto: Number(o.OR_PRE_TOT) || 0,
    fechas: {
      ingreso: texto(o.OR_FEC_ING) || null,
      prometida: texto(o.OR_FEC_PRO) || null,
      inicio: texto(o.OR_FEC_INI) || null,
      fin: texto(o.OR_FEC_FIN) || null,
      entrega: texto(o.OR_FEC_ENT) || null,
    },
    materiales: (detalle.materiales as Fila[]).map((x) => ({
      articulo: String(x.OM_ARTICUL ?? '').slice(1).trim(),
      descripcion: texto(x.AR_DESC),
      cantidad: Number(x.OM_CANTID_) || 0,
    })),
    comprobante: comprobante
      ? { clave: texto(comprobante.DOC_CLAVE_), tipo: texto(comprobante.DOC_TIPDOC), numero: numeroVisible(comprobante.DOC_NRODOC), total: Number(comprobante.DOC_TOTAL_) || 0 }
      : null,
  }
}
