// Contrato HTTP de la app. Las reglas viven en dominio/; acá solo se arma cada ruta.
import type { Ruta } from './http.ts'
import type { Deps } from './dominio/deps.ts'
import { actualizarPerfil, login, perfil } from './dominio/clientes.ts'
import { cuenta, documento, documentoDelPanel, pdfDocumento } from './dominio/cuenta.ts'
import { canjear, puntos } from './dominio/puntos.ts'
import { escribir, marcarLeidos, orden, ordenes, responder, solicitar } from './dominio/servicio.ts'
import { notaDeVenta } from './dominio/ventas.ts'
import { VERSION } from './version.ts'
import { sinConexion } from './nube/historial.ts'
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

const r = (metodo: string, patron: RegExp, manejar: Ruta['manejar'], acceso: Ruta['acceso'] = 'cliente'): Ruta => ({ metodo, patron, manejar, acceso })

export const rutas = (d: Deps): Ruta[] => [
  r('GET', /^\/health$/, () => ({ ok: true, version: VERSION }), 'publica'),
  r('POST', /^\/auth\/login$/, ({ body }) => login(d, body), 'publica'),

  r('GET', /^\/clientes\/me$/, ({ cliente }) => perfil(d, cliente)),
  r('PATCH', /^\/clientes\/me$/, ({ cliente, body }) => actualizarPerfil(d, cliente, body)),

  r('GET', /^\/rubros$/, () => d.sistema.rubros(), 'publica'),
  r('GET', /^\/articulos$/, () => d.sistema.articulosVenta(), 'publica'),
  r('GET', /^\/cotizacion$/, () => d.sistema.cotizacion(), 'publica'),
  r('GET', /^\/tipodocu$/, () => [...d.sistema.tipos().values()], 'publica'),
  r('GET', /^\/promo$/, () => d.contenido.leer().promo, 'publica'),
  r('GET', /^\/avisos$/, () => d.contenido.leer().avisos),

  // ?desde=YYYY-MM-DD acota la lista; el saldo siempre es sobre todo el historial.
  r('GET', /^\/cuenta$/, ({ cliente, query }) => cuenta(d, cliente, query.get('desde') ?? undefined)),
  r('GET', /^\/documentos\/([^/]+)$/, ({ cliente, params: [clave] }) => documento(d, cliente, clave)),
  r('GET', /^\/documentos\/([^/]+)\/pdf$/, ({ cliente, params: [clave] }) => pdfDocumento(d, cliente, clave)),
  // body: { items: [{ AR_CODI, cantidad }], medio: 'mp' | 'tarjeta' | 'transf' }
  r('POST', /^\/notas-venta$/, ({ cliente, body }) => notaDeVenta(d, cliente, body)),

  r('GET', /^\/puntos$/, ({ cliente }) => puntos(d, cliente)),
  r('POST', /^\/canjes$/, ({ cliente, body }) => canjear(d, cliente, body.premio)),

  r('GET', /^\/ordenes$/, ({ cliente }) => ordenes(d, cliente)),
  r('GET', /^\/ordenes\/(\d+)$/, ({ cliente, params: [n] }) => orden(d, cliente, n)),
  // body: { aprobado, motivo?, condiciones, estimada }
  r('POST', /^\/ordenes\/(\d+)\/respuesta$/, ({ cliente, body, params: [n] }) => responder(d, cliente, n, body)),
  r('POST', /^\/ordenes\/(\d+)\/mensajes$/, ({ cliente, body, params: [n] }) => escribir(d, cliente, n, body.texto)),
  r('POST', /^\/ordenes\/(\d+)\/leidos$/, ({ cliente, params: [n] }) => marcarLeidos(d, cliente, n)),

  r('GET', /^\/solicitudes$/, ({ cliente }) => d.app.solicitudes(cliente)),
  r('POST', /^\/solicitudes$/, ({ cliente, body }) => solicitar(d, cliente, body)),

  // ---- Panel del local (/admin en la app)
  r('POST', /^\/admin\/login$/, ({ body }) => loginAdmin(d, body), 'publica'),
  // Lo hecho con el local apagado: lo que espera en la nube y lo que ya se cargó, con su resultado
  r('GET', /^\/admin\/sin-conexion$/, () => sinConexion(d, d.enLaNube), 'admin'),
  // ?q=texto&filtro=todos|con|sin&desde=0
  r('GET', /^\/admin\/clientes$/, ({ query }) => buscarClientes(d, (query.get('q') ?? '').trim(), query.get('filtro') ?? 'todos', Number(query.get('desde') ?? 0)), 'admin'),
  // body: { clave } — da de alta la cuenta o cambia la clave
  r('POST', /^\/admin\/clientes\/([^/]+)\/clave$/, ({ body, params: [c] }) => fijarCuenta(d, c, body), 'admin'),
  r('DELETE', /^\/admin\/clientes\/([^/]+)\/clave$/, ({ params: [c] }) => quitarCuenta(d, c), 'admin'),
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
  r('GET', /^\/admin\/sistema\/articulos$/, ({ admin, query }) => articulosDelSistema(d, admin, query.get('q') ?? ''), 'admin'),
  r('GET', /^\/admin\/sistema\/clientes\/([^/]+)\/equipos$/, ({ admin, params: [c] }) => equiposCliente(d, admin, c), 'admin'),
  r('GET', /^\/admin\/sistema\/clientes\/([^/]+)\/pendientes$/, ({ admin, params: [c] }) => pendientesCliente(d, admin, c), 'admin'),
  r('GET', /^\/admin\/sistema\/proveedores$/, ({ admin }) => proveedoresDelSistema(d, admin), 'admin'),
  r('POST', /^\/admin\/sistema\/proveedores$/, ({ admin, body }) => altaProveedorEnSistema(d, admin, body), 'admin'),
  r('GET', /^\/admin\/sistema\/proveedores\/([^/]+)$/, ({ admin, params: [c] }) => proveedorDelSistema(d, admin, c), 'admin'),
  r('PATCH', /^\/admin\/sistema\/proveedores\/([^/]+)$/, ({ admin, body, params: [c] }) => cambioProveedorEnSistema(d, admin, c, body), 'admin'),
  r('GET', /^\/admin\/sistema\/proveedores\/([^/]+)\/pendientes$/, ({ admin, params: [c] }) => pendientesProveedor(d, admin, c), 'admin'),
  r('GET', /^\/admin\/sistema\/cheques-en-cartera$/, ({ admin }) => chequesEnCartera(d, admin), 'admin'),
  r('GET', /^\/admin\/sistema\/cupones-en-cartera$/, ({ admin }) => cuponesEnCartera(d, admin), 'admin'),
  // Ventas
  r('POST', /^\/admin\/sistema\/notas-venta$/, ({ admin, body }) => notaDeVentaEnSistema(d, admin, body), 'admin'),
  r('POST', /^\/admin\/sistema\/notas-venta\/previa$/, ({ body }) => previaVenta(d, body), 'admin'),
  r('GET', /^\/admin\/sistema\/notas-venta\/anulables$/, ({ admin }) => notasDeVentaAnulables(d, admin), 'admin'),
  r('POST', /^\/admin\/sistema\/notas-venta\/([A-Z0-9]+)\/anulacion$/, ({ admin, params: [n] }) => anularNotaDeVentaEnSistema(d, admin, n), 'admin'),
  r('POST', /^\/admin\/sistema\/presupuestos$/, ({ admin, body }) => presupuestoEnSistema(d, admin, body), 'admin'),
  // Cobranza, pagos y caja
  r('POST', /^\/admin\/sistema\/recibos$/, ({ admin, body }) => reciboEnSistema(d, admin, body), 'admin'),
  r('POST', /^\/admin\/sistema\/pagos-proveedores$/, ({ admin, body }) => pagoProveedorEnSistema(d, admin, body), 'admin'),
  r('POST', /^\/admin\/sistema\/depositos$/, ({ admin, body }) => depositoEnSistema(d, admin, body), 'admin'),
  r('POST', /^\/admin\/sistema\/caja$/, ({ admin, body }) => movimientoCajaEnSistema(d, admin, body), 'admin'),
  r('GET', /^\/admin\/sistema\/caja\/cierre$/, ({ admin }) => cierreCajaPrevio(d, admin), 'admin'),
  r('POST', /^\/admin\/sistema\/caja\/cierre$/, ({ admin }) => cierreCajaEnSistema(d, admin), 'admin'),
  r('POST', /^\/admin\/sistema\/saldos-anteriores$/, ({ admin, body }) => saldoAnteriorEnSistema(d, admin, body), 'admin'),
  r('POST', /^\/admin\/sistema\/compras$/, ({ admin, body }) => compraEnSistema(d, admin, body), 'admin'),

  // Artículos y precios
  r('GET', /^\/admin\/sistema\/catalogo$/, ({ admin, query }) => catalogoDelSistema(d, admin, query), 'admin'),
  r('GET', /^\/admin\/sistema\/articulos\/([^/]+)$/, ({ admin, params: [a] }) => articuloDelSistema(d, admin, a), 'admin'),
  r('POST', /^\/admin\/sistema\/articulos$/, ({ admin, body }) => altaArticuloEnSistema(d, admin, body), 'admin'),
  r('PATCH', /^\/admin\/sistema\/articulos\/([^/]+)$/, ({ admin, body, params: [a] }) => cambioArticuloEnSistema(d, admin, a, body), 'admin'),
  r('POST', /^\/admin\/sistema\/precios$/, ({ admin, body }) => actualizarPreciosEnSistema(d, admin, body), 'admin'),
  r('POST', /^\/admin\/sistema\/rubros$/, ({ admin, body }) => altaRubroEnSistema(d, admin, body), 'admin'),
  r('PATCH', /^\/admin\/sistema\/rubros\/(\d+)$/, ({ admin, body, params: [n] }) => cambioRubroEnSistema(d, admin, Number(n), body), 'admin'),
  r('POST', /^\/admin\/sistema\/rubros\/(\d+)\/subrubros$/, ({ admin, body, params: [n] }) => altaSubrubroEnSistema(d, admin, Number(n), body), 'admin'),
  r('PATCH', /^\/admin\/sistema\/rubros\/(\d+)\/subrubros\/(\d+)$/, ({ admin, body, params: [n, m] }) => cambioSubrubroEnSistema(d, admin, Number(n), Number(m), body), 'admin'),
  // Stock y cotización
  r('POST', /^\/admin\/sistema\/ajustes-stock$/, ({ admin, body }) => ajusteStockEnSistema(d, admin, body), 'admin'),
  r('GET', /^\/admin\/sistema\/ajustes-stock$/, ({ admin }) => ajustesStockRecientes(d, admin), 'admin'),
  r('POST', /^\/admin\/sistema\/ajustes-stock\/(\d+)\/anulacion$/, ({ admin, params: [n] }) => anularAjusteStockEnSistema(d, admin, n), 'admin'),
  r('POST', /^\/admin\/sistema\/cotizaciones$/, ({ admin, body }) => cotizacionEnSistema(d, admin, body), 'admin'),
  // Clientes
  r('POST', /^\/admin\/sistema\/clientes$/, ({ admin, body }) => altaClienteEnSistema(d, admin, body), 'admin'),
  r('GET', /^\/admin\/sistema\/clientes\/([^/]+)$/, ({ admin, params: [c] }) => clienteDelSistema(d, admin, c), 'admin'),
  r('PATCH', /^\/admin\/sistema\/clientes\/([^/]+)$/, ({ admin, body, params: [c] }) => cambioClienteEnSistema(d, admin, c, body), 'admin'),
  // Servicio técnico
  // ?q=&estado=abiertas|todas|DD|XX|RR|EE|AA
  r('GET', /^\/admin\/sistema\/ordenes$/, ({ admin, query }) => buscarOrdenes(d, admin, query.get('q') ?? '', query.get('estado') ?? 'abiertas'), 'admin'),
  r('POST', /^\/admin\/sistema\/ordenes$/, ({ admin, body }) => ingresoOrdenEnSistema(d, admin, body), 'admin'),
  r('POST', /^\/admin\/sistema\/ordenes\/(\d+)\/pasos$/, ({ admin, body, params: [n] }) => pasoOrdenEnSistema(d, admin, n, body), 'admin'),
  r('POST', /^\/admin\/sistema\/ordenes\/(\d+)\/materiales$/, ({ admin, body, params: [n] }) => materialesOrdenEnSistema(d, admin, n, body), 'admin'),
]
