// Contrato HTTP de la app. Las reglas viven en dominio/; acá solo se arma cada ruta.
import type { Ruta } from './http.ts'
import type { Deps } from './dominio/deps.ts'
import { actualizarPerfil, login, perfil } from './dominio/clientes.ts'
import { cuenta, documento, documentoDelPanel, pdfDocumento } from './dominio/cuenta.ts'
import { canjear, puntos } from './dominio/puntos.ts'
import { escribir, marcarLeidos, orden, ordenes, responder, solicitar } from './dominio/servicio.ts'
import { cambiarEstadoReserva, cancelarReserva, catalogoParaLaApp, misReservas, reservar, reservasDelPanel } from './dominio/reservas.ts'
import { VERSION } from './version.ts'
import { actividad, quitarPendiente } from './nube/historial.ts'
import { conActividad, frase, nombreCliente, nro, pesos, type Traza } from './dominio/actividad.ts'
import { comprobanteDelSistema, consultarComprobantes } from './dominio/consultas/comprobantes.ts'
import { cuentaCorriente } from './dominio/consultas/cuentaCorriente.ts'
import { consultarCaja } from './dominio/consultas/caja.ts'
import { existenciaValuada, movimientosArticulo } from './dominio/consultas/stock.ts'
import { consultarOrdenes, ordenDelSistema } from './dominio/consultas/ordenes.ts'
import { consultarVentas } from './dominio/consultas/ventas.ts'
import { libroIva } from './dominio/consultas/iva.ts'
import { buscarClientes, loginAdmin, quitarCuenta, fijarCuenta } from './dominio/admin.ts'
import { notaDeVentaEnSistema, presupuestoEnSistema, previaVenta } from './dominio/escritura/ventas.ts'
import { ajusteStockEnSistema, cotizacionEnSistema } from './dominio/escritura/stock.ts'
import { altaRubroEnSistema, altaSubrubroEnSistema, cambioRubroEnSistema, cambioSubrubroEnSistema } from './dominio/escritura/rubros.ts'
import { ajustesStockRecientes, anularAjusteStockEnSistema, anularNotaDeVentaEnSistema, notasDeVentaAnulables } from './dominio/escritura/anulaciones.ts'
import { altaClienteEnSistema, cambioClienteEnSistema, clienteDelSistema } from './dominio/escritura/clientes.ts'
import { buscarOrdenes, equiposCliente, ingresoOrdenEnSistema, materialesOrdenEnSistema, pasoOrdenEnSistema } from './dominio/escritura/servicio.ts'
import { pendientesCliente, reciboEnSistema } from './dominio/escritura/cobranza.ts'
import {
  altaProveedorEnSistema, cambioProveedorEnSistema, chequesEnCartera, pagoProveedorEnSistema, pendientesProveedor, proveedorDelSistema, proveedoresDelSistema,
} from './dominio/escritura/proveedores.ts'
import { actualizarPreciosEnSistema, altaArticuloEnSistema, articuloDelSistema, cambioArticuloEnSistema, catalogoDelSistema } from './dominio/escritura/articulos.ts'
import { cuponesEnCartera, depositoEnSistema } from './dominio/escritura/bancos.ts'
import { compraEnSistema } from './dominio/escritura/compras.ts'
import { saldoAnteriorEnSistema } from './dominio/escritura/saldos.ts'
import { articulosDelSistema, cierreCajaEnSistema, cierreCajaPrevio, maestrosDelSistema, movimientoCajaEnSistema } from './dominio/escritura/caja.ts'

const r = (metodo: string, patron: RegExp, manejar: Ruta['manejar'], acceso: Ruta['acceso'] = 'cliente', traza?: Traza | false): Ruta =>
  ({ metodo, patron, manejar, acceso, traza })

/**
 * Las rutas de la API. Toda ruta que escribe dice cómo queda en la actividad (su `traza`, en palabras del local y con
 * el número que devolvió): la trazabilidad la arma dominio/actividad.ts sobre esta lista, y no arranca si falta una.
 */
export const rutas = (d: Deps): Ruta[] => {
  const cli = (codigo: unknown) => nombreCliente(d, codigo)
  const texto = (v: unknown, largo = 60) => {
    const t = String(v ?? '').trim()
    return t.length > largo ? `“${t.slice(0, largo)}…”` : t ? `“${t}”` : undefined
  }
  const lista: Ruta[] = [
  r('GET', /^\/health$/, () => ({ ok: true, version: VERSION }), 'publica'),
  r('POST', /^\/auth\/login$/, ({ body }) => login(d, body), 'publica', false),

  r('GET', /^\/clientes\/me$/, ({ cliente }) => perfil(d, cliente)),
  r('PATCH', /^\/clientes\/me$/, ({ cliente, body }) => actualizarPerfil(d, cliente, body), 'cliente', () => 'Cambió su foto o sus avisos'),

  r('GET', /^\/rubros$/, () => d.sistema.rubros(), 'publica'),
  r('GET', /^\/articulos$/, () => catalogoParaLaApp(d), 'publica'),
  r('GET', /^\/cotizacion$/, () => d.sistema.cotizacion(), 'publica'),
  r('GET', /^\/tipodocu$/, () => [...d.sistema.tipos().values()], 'publica'),
  r('GET', /^\/promo$/, () => d.contenido.leer().promo, 'publica'),
  r('GET', /^\/avisos$/, () => d.contenido.leer().avisos),

  // ?desde=YYYY-MM-DD acota la lista; el saldo siempre es sobre todo el historial.
  r('GET', /^\/cuenta$/, ({ cliente, query }) => cuenta(d, cliente, query.get('desde') ?? undefined)),
  r('GET', /^\/documentos\/([^/]+)$/, ({ cliente, params: [clave] }) => documento(d, cliente, clave)),
  r('GET', /^\/documentos\/([^/]+)\/pdf$/, ({ cliente, params: [clave] }) => pdfDocumento(d, cliente, clave)),
  // Reservas: se pagan al retirar en el local. body: { clave, items: [{ AR_CODI, cantidad }] }
  r('GET', /^\/reservas$/, ({ cliente }) => misReservas(d, cliente)),
  r('POST', /^\/reservas$/, ({ cliente, body }) => reservar(d, cliente, body), 'cliente',
    (_, x) => frase('Reservó para retirar', nro(x?.nro), pesos(x?.total) && `por ${pesos(x?.total)}`)),
  r('POST', /^\/reservas\/(\d+)\/cancelacion$/, ({ cliente, params: [n] }) => cancelarReserva(d, cliente, Number(n)), 'cliente',
    ({ params: [n] }) => frase('Canceló la reserva', nro(n))),

  r('GET', /^\/puntos$/, ({ cliente }) => puntos(d, cliente)),
  r('POST', /^\/canjes$/, ({ cliente, body }) => canjear(d, cliente, body.premio), 'cliente',
    ({ body }, c) => frase('Canjeó puntos por', body.premio, c?.codigo && `(cupón ${c.codigo})`)),

  r('GET', /^\/ordenes$/, ({ cliente }) => ordenes(d, cliente)),
  r('GET', /^\/ordenes\/(\d+)$/, ({ cliente, params: [n] }) => orden(d, cliente, n)),
  // body: { aprobado, motivo?, condiciones, estimada }
  r('POST', /^\/ordenes\/(\d+)\/respuesta$/, ({ cliente, body, params: [n] }) => responder(d, cliente, n, body), 'cliente',
    ({ body, params: [n] }) => frase(body.aprobado === true ? 'Aprobó' : 'Rechazó', 'el presupuesto de la orden', n, body.aprobado !== true && texto(body.motivo))),
  r('POST', /^\/ordenes\/(\d+)\/mensajes$/, ({ cliente, body, params: [n] }) => escribir(d, cliente, n, body.texto), 'cliente',
    ({ body, params: [n] }) => frase('Mensaje en la orden', n + ':', texto(body.texto))),
  // Marcar leídos no cambia nada del sistema ni de lo que ve el local.
  r('POST', /^\/ordenes\/(\d+)\/leidos$/, ({ cliente, params: [n] }) => marcarLeidos(d, cliente, n), 'cliente', false),

  r('GET', /^\/solicitudes$/, ({ cliente }) => d.app.solicitudes(cliente)),
  r('POST', /^\/solicitudes$/, ({ cliente, body }) => solicitar(d, cliente, body), 'cliente',
    ({ body }, s) => frase('Pidió un service', s?.nro && `(${nro(s.nro)})`, 'para', texto(body.equipo, 40))),

  // ---- Panel del local (/admin en la app)
  r('POST', /^\/admin\/login$/, ({ body }) => loginAdmin(d, body), 'publica', false),
  // Todo lo que la app y el panel cambiaron, más lo que espera en la nube. ?desde=&hasta=&q=&resultado=ok|error&origen=local|nube&inicio=
  r('GET', /^\/admin\/actividad$/, ({ query }) => actividad(d, todas, d.enLaNube, query), 'admin'),
  r('POST', /^\/admin\/actividad\/pendientes\/quitar$/, ({ body }) => quitarPendiente(d.enLaNube, body), 'admin',
    ({ body }) => frase('Quitó de la espera:', texto(body.accion, 80) || 'algo sin mandar')),
  // Reservas de la app. ?ver=abiertas|todas&q=
  r('GET', /^\/admin\/reservas$/, ({ query }) => reservasDelPanel(d, query), 'admin'),
  // body: { estado: 'lista' | 'retirada' | 'cancelada' }
  r('POST', /^\/admin\/reservas\/(\d+)\/estado$/, ({ body, params: [n] }) => cambiarEstadoReserva(d, Number(n), body.estado), 'admin',
    ({ body, params: [n] }, x) => frase(
      { lista: 'Marcó lista para retirar la reserva', retirada: 'Entregó la reserva', cancelada: 'Canceló la reserva' }[String(body.estado)] ?? 'Cambió la reserva',
      nro(n), x?.nombre && `de ${x.nombre}`)),
  // ?q=texto&filtro=todos|con|sin&desde=0
  r('GET', /^\/admin\/clientes$/, ({ query }) => buscarClientes(d, (query.get('q') ?? '').trim(), query.get('filtro') ?? 'todos', Number(query.get('desde') ?? 0)), 'admin'),
  // body: { clave } — da de alta la cuenta o cambia la clave
  r('POST', /^\/admin\/clientes\/([^/]+)\/clave$/, ({ body, params: [c] }) => fijarCuenta(d, c, body), 'admin',
    ({ params: [c] }, x) => frase(x?.nueva ? 'Dio de alta la cuenta de la app de' : 'Dio o cambió la clave de la app de', cli(c))),
  r('DELETE', /^\/admin\/clientes\/([^/]+)\/clave$/, ({ params: [c] }) => quitarCuenta(d, c), 'admin', ({ params: [c] }) => frase('Quitó la cuenta de la app de', cli(c))),
  // Un comprobante del cliente (lo recién grabado desde el panel, para bajarlo en PDF), como lo ve el cliente en la app
  r('GET', /^\/admin\/clientes\/([^/]+)\/documentos\/([^/]+)$/, ({ params: [c, clave] }) => ({ documento: documentoDelPanel(d, c, clave), cliente: perfil(d, c) }), 'admin'),
  r('GET', /^\/admin\/clientes\/([^/]+)\/documentos\/([^/]+)\/pdf$/, ({ params: [c, clave] }) => pdfDocumento(d, c, clave, true), 'admin'),

  // ---- Consultas del panel: solo leen el sistema (andan en cualquier instalación, escriba o no)
  // ?desde=&hasta=&lado=C|P&tipo=FC,FE&q=&anulados=no&inicio=0
  r('GET', /^\/admin\/consultas\/comprobantes$/, ({ query }) => consultarComprobantes(d, query), 'admin'),
  r('GET', /^\/admin\/consultas\/comprobantes\/([^/]+)$/, ({ params: [clave] }) => comprobanteDelSistema(d, clave), 'admin'),
  // ?lado=C|P&cuenta=&desde=
  r('GET', /^\/admin\/consultas\/cuenta-corriente$/, ({ query }) => cuentaCorriente(d, query), 'admin'),
  // ?desde=&hasta=&concepto=
  r('GET', /^\/admin\/consultas\/caja$/, ({ query }) => consultarCaja(d, query), 'admin'),
  // ?rubro=&q=&todos=si
  r('GET', /^\/admin\/consultas\/stock$/, ({ query }) => existenciaValuada(d, query), 'admin'),
  // ?desde=
  r('GET', /^\/admin\/consultas\/articulos\/([^/]+)\/movimientos$/, ({ params: [a], query }) => movimientosArticulo(d, a, query), 'admin'),
  // ?desde=&hasta=&estado=&tecnico=&q=&inicio=
  r('GET', /^\/admin\/consultas\/ordenes$/, ({ query }) => consultarOrdenes(d, query), 'admin'),
  r('GET', /^\/admin\/consultas\/ordenes\/(\d+)$/, ({ params: [n] }) => ordenDelSistema(d, n), 'admin'),
  // ?desde=&hasta=&agrupar=dia|mes|usuario|cliente|articulo|rubro&nv=si
  r('GET', /^\/admin\/consultas\/ventas$/, ({ query }) => consultarVentas(d, query), 'admin'),
  // ?libro=ventas|compras&periodo=AAAAMM
  r('GET', /^\/admin\/consultas\/iva$/, ({ query }) => libroIva(d, query), 'admin'),

  // ---- Escritura en el sistema (solo si config.json tiene "escritura"). El body de cada una, en dominio/escritura/.
  // Lo que el panel necesita para armar los pedidos (lee la carpeta en la que escribe)
  r('GET', /^\/admin\/sistema\/maestros$/, ({ admin }) => maestrosDelSistema(d, admin), 'admin'),
  r('GET', /^\/admin\/sistema\/articulos$/, ({ admin, query }) => articulosDelSistema(d, admin, query.get('q') ?? '', query.get('codigos')?.split(',').filter(Boolean)), 'admin'),
  r('GET', /^\/admin\/sistema\/clientes\/([^/]+)\/equipos$/, ({ admin, params: [c] }) => equiposCliente(d, admin, c), 'admin'),
  r('GET', /^\/admin\/sistema\/clientes\/([^/]+)\/pendientes$/, ({ admin, params: [c] }) => pendientesCliente(d, admin, c), 'admin'),
  r('GET', /^\/admin\/sistema\/proveedores$/, ({ admin }) => proveedoresDelSistema(d, admin), 'admin'),
  r('POST', /^\/admin\/sistema\/proveedores$/, ({ admin, body }) => altaProveedorEnSistema(d, admin, body), 'admin', 
    ({ body }, x) => frase('Alta del proveedor', x?.cuenta, x?.nombre ?? body.nombre)),
  r('GET', /^\/admin\/sistema\/proveedores\/([^/]+)$/, ({ admin, params: [c] }) => proveedorDelSistema(d, admin, c), 'admin'),
  r('PATCH', /^\/admin\/sistema\/proveedores\/([^/]+)$/, ({ admin, body, params: [c] }) => cambioProveedorEnSistema(d, admin, c, body), 'admin', 
    ({ params: [c] }, x) => frase('Cambió los datos del proveedor', c, x?.cambiados?.length && `(${x.cambiados.join(', ')})`)),
  r('GET', /^\/admin\/sistema\/proveedores\/([^/]+)\/pendientes$/, ({ admin, params: [c] }) => pendientesProveedor(d, admin, c), 'admin'),
  r('GET', /^\/admin\/sistema\/cheques-en-cartera$/, ({ admin }) => chequesEnCartera(d, admin), 'admin'),
  r('GET', /^\/admin\/sistema\/cupones-en-cartera$/, ({ admin }) => cuponesEnCartera(d, admin), 'admin'),
  // Ventas
  r('POST', /^\/admin\/sistema\/notas-venta$/, ({ admin, body }) => notaDeVentaEnSistema(d, admin, body), 'admin', 
    ({ body }, x) => frase('Nota de venta', x?.comprobante, 'a', cli(body.cuenta) || 'consumidor final', x?.renglones && `(${x.renglones} ${x.renglones === 1 ? 'renglón' : 'renglones'})`, body.lista && `con la lista ${body.lista}`)),
  // Un POST que no graba (vista previa): agregarlo a soloLee (nube/sinLocal.ts), o sin el local quedaría en espera.
  r('POST', /^\/admin\/sistema\/notas-venta\/previa$/, ({ body }) => previaVenta(d, body), 'admin', false),
  r('GET', /^\/admin\/sistema\/notas-venta\/anulables$/, ({ admin }) => notasDeVentaAnulables(d, admin), 'admin'),
  r('POST', /^\/admin\/sistema\/notas-venta\/([A-Z0-9]+)\/anulacion$/, ({ admin, params: [n] }) => anularNotaDeVentaEnSistema(d, admin, n), 'admin', 
    ({ params: [n] }, x) => frase('Anuló la nota de venta', x?.numero ?? n, pesos(x?.total) && `de ${pesos(x?.total)}`)),
  r('POST', /^\/admin\/sistema\/presupuestos$/, ({ admin, body }) => presupuestoEnSistema(d, admin, body), 'admin', 
    ({ body }, x) => frase('Presupuesto', x?.comprobante, 'a', cli(body.cuenta) || 'consumidor final', body.lista && `con la lista ${body.lista}`)),
  // Cobranza, pagos y caja
  r('POST', /^\/admin\/sistema\/recibos$/, ({ admin, body }) => reciboEnSistema(d, admin, body), 'admin', 
    ({ body }, x) => frase('Recibo', nro(x?.numero), 'de', cli(x?.cuenta ?? body.cuenta), x?.saldados?.length && `(saldó ${x.saldados.join(', ')})`)),
  r('POST', /^\/admin\/sistema\/pagos-proveedores$/, ({ admin, body }) => pagoProveedorEnSistema(d, admin, body), 'admin', 
    ({ body }, x) => frase('Pago', nro(x?.numero), 'al proveedor', x?.cuenta ?? body.cuenta, x?.saldados?.length && `(saldó ${x.saldados.join(', ')})`)),
  r('POST', /^\/admin\/sistema\/depositos$/, ({ admin, body }) => depositoEnSistema(d, admin, body), 'admin', 
    (_, x) => frase('Depósito', x?.boleta && `boleta ${x.boleta}`, x?.banco && `en ${x.banco}`)),
  r('POST', /^\/admin\/sistema\/caja$/, ({ admin, body }) => movimientoCajaEnSistema(d, admin, body), 'admin', 
    ({ body }, x) => frase(x?.ingegr === 'E' ? 'Egreso de caja' : x?.ingegr === 'I' ? 'Ingreso de caja' : 'Movimiento de caja', x?.concepto && `(${String(x.concepto).trim()})`, pesos(body.importe ?? body.mayor), texto(body.observacion, 40))),
  r('GET', /^\/admin\/sistema\/caja\/cierre$/, ({ admin }) => cierreCajaPrevio(d, admin), 'admin'),
  r('POST', /^\/admin\/sistema\/caja\/cierre$/, ({ admin }) => cierreCajaEnSistema(d, admin), 'admin', 
    (_, x) => frase('Cerró la caja', nro(x?.numero), x?.desde && `(del ${x.desde} al ${x.hasta})`)),
  r('POST', /^\/admin\/sistema\/saldos-anteriores$/, ({ admin, body }) => saldoAnteriorEnSistema(d, admin, body), 'admin', 
    ({ body }, x) => frase('Saldo anterior de', x?.nombre ? `${x.cuenta} ${x.nombre}` : body.cuenta, pesos(x?.importe) && `por ${pesos(x?.importe)}`)),
  r('POST', /^\/admin\/sistema\/compras$/, ({ admin, body }) => compraEnSistema(d, admin, body), 'admin', 
    ({ body }, x) => frase(body.gasto ? 'Gasto' : 'Compra', x?.comprobante, 'del proveedor', body.cuenta, pesos(x?.total) && `por ${pesos(x?.total)}`)),

  // Artículos y precios
  r('GET', /^\/admin\/sistema\/catalogo$/, ({ admin, query }) => catalogoDelSistema(d, admin, query), 'admin'),
  r('GET', /^\/admin\/sistema\/articulos\/([^/]+)$/, ({ admin, params: [a] }) => articuloDelSistema(d, admin, a), 'admin'),
  r('POST', /^\/admin\/sistema\/articulos$/, ({ admin, body }) => altaArticuloEnSistema(d, admin, body), 'admin', 
    ({ body }, x) => frase('Alta del artículo', x?.codigo, texto(body.descripcion, 50))),
  r('PATCH', /^\/admin\/sistema\/articulos\/([^/]+)$/, ({ admin, body, params: [a] }) => cambioArticuloEnSistema(d, admin, a, body), 'admin', 
    ({ params: [a] }) => frase('Cambió el artículo', a)),
  r('POST', /^\/admin\/sistema\/precios$/, ({ admin, body }) => actualizarPreciosEnSistema(d, admin, body), 'admin', 
    ({ body }, x) => (body.previa ? null : frase('Cambió precios', typeof body.porcentaje === 'number' && `${body.porcentaje > 0 ? '+' : ''}${body.porcentaje}%`, body.proveedor && `del proveedor ${body.proveedor}`, body.rubro && `del rubro ${body.rubro}`, body.subrubro && `/${body.subrubro}`, x?.articulos !== undefined && `(${x.articulos} artículos)`))),
  r('POST', /^\/admin\/sistema\/rubros$/, ({ admin, body }) => altaRubroEnSistema(d, admin, body), 'admin', 
    ({ body }, x) => frase('Alta del rubro', x?.codigo, x?.nombre ?? body.nombre)),
  r('PATCH', /^\/admin\/sistema\/rubros\/(\d+)$/, ({ admin, body, params: [n] }) => cambioRubroEnSistema(d, admin, Number(n), body), 'admin', 
    ({ body, params: [n] }) => frase('Cambió el rubro', n, texto(body.nombre, 40))),
  r('POST', /^\/admin\/sistema\/rubros\/(\d+)\/subrubros$/, ({ admin, body, params: [n] }) => altaSubrubroEnSistema(d, admin, Number(n), body), 'admin', 
    ({ body, params: [n] }, x) => frase('Alta del subrubro', x?.codigo, x?.nombre ?? body.nombre, 'en el rubro', n)),
  r('PATCH', /^\/admin\/sistema\/rubros\/(\d+)\/subrubros\/(\d+)$/, ({ admin, body, params: [n, m] }) => cambioSubrubroEnSistema(d, admin, Number(n), Number(m), body), 'admin', 
    ({ body, params: [n, m] }) => frase('Cambió el subrubro', `${n}/${m}`, texto(body.nombre, 40))),
  // Stock y cotización
  r('POST', /^\/admin\/sistema\/ajustes-stock$/, ({ admin, body }) => ajusteStockEnSistema(d, admin, body), 'admin', 
    ({ body }, x) => frase('Ajuste de stock', nro(x?.numero), 'del artículo', x?.articulo ?? body.articulo, `(${Number(x?.cantidad ?? body.cantidad) > 0 ? '+' : ''}${x?.cantidad ?? body.cantidad})`)),
  r('GET', /^\/admin\/sistema\/ajustes-stock$/, ({ admin }) => ajustesStockRecientes(d, admin), 'admin'),
  r('POST', /^\/admin\/sistema\/ajustes-stock\/(\d+)\/anulacion$/, ({ admin, params: [n] }) => anularAjusteStockEnSistema(d, admin, n), 'admin', 
    ({ params: [n] }, x) => frase('Anuló el ajuste de stock', nro(n), x?.articulo && `del artículo ${x.articulo}`)),
  r('POST', /^\/admin\/sistema\/cotizaciones$/, ({ admin, body }) => cotizacionEnSistema(d, admin, body), 'admin', 
    ({ body }, x) => frase('Dólar del día:', pesos(x?.cotizacion ?? body.cotizacion))),
  // Clientes
  r('POST', /^\/admin\/sistema\/clientes$/, ({ admin, body }) => altaClienteEnSistema(d, admin, body), 'admin', 
    ({ body }, x) => frase('Alta del cliente', x?.codigo, x?.nombre ?? body.nombre)),
  r('GET', /^\/admin\/sistema\/clientes\/([^/]+)$/, ({ admin, params: [c] }) => clienteDelSistema(d, admin, c), 'admin'),
  r('PATCH', /^\/admin\/sistema\/clientes\/([^/]+)$/, ({ admin, body, params: [c] }) => cambioClienteEnSistema(d, admin, c, body), 'admin', 
    ({ params: [c] }, x) => frase('Cambió los datos del cliente', cli(c), x?.cambiados?.length && `(${x.cambiados.join(', ')})`)),
  // Servicio técnico
  // ?q=&estado=abiertas|todas|DD|XX|RR|EE|AA
  r('GET', /^\/admin\/sistema\/ordenes$/, ({ admin, query }) => buscarOrdenes(d, admin, query.get('q') ?? '', query.get('estado') ?? 'abiertas'), 'admin'),
  r('POST', /^\/admin\/sistema\/ordenes$/, ({ admin, body }) => ingresoOrdenEnSistema(d, admin, body), 'admin', 
    ({ body }, x) => frase('Ingresó la orden', x?.orden, 'de', cli(x?.cliente ?? body.cliente), texto(body.falla, 40))),
  r('POST', /^\/admin\/sistema\/ordenes\/(\d+)\/pasos$/, ({ admin, body, params: [n] }) => pasoOrdenEnSistema(d, admin, n, body), 'admin', 
    ({ body, params: [n] }, x) => frase('Orden', n + ':', x?.paso ?? body.paso, x?.estadoAnterior && `(estaba en ${x.estadoAnterior})`)),
  r('POST', /^\/admin\/sistema\/ordenes\/(\d+)\/materiales$/, ({ admin, body, params: [n] }) => materialesOrdenEnSistema(d, admin, n, body), 'admin', 
    ({ body, params: [n] }, x) => frase('Materiales en la orden', n, `(${x?.materiales ?? (Array.isArray(body.materiales) ? body.materiales.length : '?')})`)),
  ]
  // `todas` la usa la actividad para describir lo que espera en la nube con las mismas trazas.
  const todas = conActividad(d, lista)
  return todas
}
