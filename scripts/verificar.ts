// Verifica las acciones contra lo que escribió sistema.exe en el año (solo lee la carpeta).
//
//   node scripts/verificar.ts <carpeta del sistema> [acción] [desde AAAA-MM-DD]
//
// Sin acción, corre todas. Acciones: ver ACCIONES abajo.

import { Datos, informar } from './verificar/comun.ts'
import { casosVenta } from './verificar/ventas.ts'
import { casosAjuste, casosCotizacion } from './verificar/stock.ts'
import { casosAltaCliente } from './verificar/clientes.ts'
import { casosIngresoOrden } from './verificar/servicio.ts'
import { casosRecibo } from './verificar/recibos.ts'
import { casosMovimientoCaja } from './verificar/caja.ts'
import { casosPagoProveedor } from './verificar/pagos.ts'
import { casosDeposito } from './verificar/depositos.ts'
import { casosAltaArticulo } from './verificar/articulos.ts'
import { casosCompra } from './verificar/compras.ts'
import { casosCierre } from './verificar/cierres.ts'
import { casosAltaProveedor } from './verificar/proveedores.ts'
import { casosSaldoAnterior } from './verificar/saldos.ts'
import { casosRubro } from './verificar/rubros.ts'

// DOC_PAGADO / DOC_ANULED: estado posterior a la carga (se cobra, se anula); no lo escribe la acción.
const ESTADO_DOC = ['DOC_PAGADO', 'DOC_ANULED']
const ORDEN_DESPUES = ['OR_ESTADO_', 'OR_TECNICO', 'OR_FEC_INI', 'OR_HOR_INI', 'OR_FEC_FIN', 'OR_HOR_FIN', 'OR_FEC_ENT', 'OR_HOR_ENT', 'OR_PRE_TOT',
  'OR_FACTURA', 'OR_OBSREP1', 'OR_OBSREP2', 'OR_OBSREP3', 'OR_I_MOBRA', 'OR_IMOCOBR', 'OR_OBSPRE1', 'OR_OBSPRE2', 'OR_OBSPRE3', 'OR_OBSPRE4', 'OR_OBSERVA']
const RECIBO_DESPUES = [...ESTADO_DOC, 'CAJ_CTRL__', 'CH_DESTI', 'CH_FECSA', 'CH_SALID', 'CH_SUPRO', 'CH_PROVE', 'CH_DEVOL', 'CH_DEV_P', 'CH_REC_P', 'CH_SUCNUE', 'CH_CTA_T',
  'CP_CONFIR', 'CP_ULTIMO', 'CP_RESUME', 'CP_DESTIN', 'CP_FECSAL', 'CP_COBRCUO', 'CP_COBRIMP']
const CLIENTE_DESPUES = ['CLI_VENDE', 'CLI_LISTA', 'CLI_L_CRED', 'CLI_PLAZO_', 'CLI_TIPCLI', 'CLI_CLACLI', 'CLI_CRITER', 'CLI_ACTIVO', 'CLI_MARCA_', 'CLI_F_ADEU', 'CLI_F_VENC', 'CLI_ENCARG', 'CLI_INGB', 'CLI_TINGB']

const ACCIONES: Record<string, (d: Datos, desde: string) => number> = {
  nv: (d, desde) => informar(`NV vigentes desde ${desde}`, casosVenta(d, 'NV', desde), { ignorar: ESTADO_DOC }),
  presupuesto: (d, desde) => informar(`PR vigentes desde ${desde}`, casosVenta(d, 'PR', desde), { ignorar: ESTADO_DOC }),
  // AS_FEC_DEV / AS_PROVEED / AS_DESCRIP / AS_COMENTA: los completa después el seguimiento de RMA, no el ajuste.
  ajuste: (d, desde) => informar(`Ajustes de stock desde ${desde}`, casosAjuste(d, desde), { ignorar: ['AS_FEC_DEV', 'AS_PROVEED', 'AS_DESCRIP', 'AS_COMENTA'] }),
  cotizacion: (d, desde) => informar(`Cotizaciones desde ${desde}`, casosCotizacion(d, desde)),
  // Lo que se carga después del alta en la ficha (vendedor, lista, crédito, clasificación) no es parte del alta.
  // Lo que la orden recibe después del ingreso (técnico, fechas de taller, presupuesto, informe, factura, estado).
  orden: (d, desde) => informar(`Órdenes ingresadas desde ${desde}`, casosIngresoOrden(d, desde), { ignorar: ORDEN_DESPUES }),
  // Lo que pasa con el recibo después (control de caja, destino de los cheques, conciliación de cupones).
  recibo: (d, desde) => informar(`Recibos de clientes desde ${desde}`, casosRecibo(d, desde), { ignorar: RECIBO_DESPUES }),
  // Lo que pasa con los cheques propios después (conciliación con el resumen del banco, anulación).
  pago: (d, desde) => informar(`Órdenes de pago a proveedores desde ${desde}`, casosPagoProveedor(d, desde),
    { ignorar: [...ESTADO_DOC, 'CAJ_CTRL__', 'CP_CONFIR', 'CP_ULTIMO', 'CP_RESUME', 'CP_SENAL_', 'CP_CUENTA', 'CP_ANULADO'] }),
  // CAJ_CTRL__: lo marca después el control de caja.
  caja: (d, desde) => informar(`Movimientos manuales de caja desde ${desde}`, casosMovimientoCaja(d, desde), { ignorar: ['CAJ_CTRL__'] }),
  // DP_RESUME / DP_CONFIR / DP_ULTIMO y CAJ_CTRL__: los marcan después la conciliación y el control de caja.
  deposito: (d, desde) => informar(`Depósitos bancarios desde ${desde}`, casosDeposito(d, desde), { ignorar: ['DP_RESUME', 'DP_CONFIR', 'DP_ULTIMO', 'CAJ_CTRL__'] }),
  // El stock lo mueven después las ventas, compras y ajustes.
  compra: (d, desde) => informar(`Comprobantes de proveedores desde ${desde}`, casosCompra(d, desde), { ignorar: ['DOC_HOWPAG', 'DOC_PAGADO', 'DOC_UPDATE', 'CAJ_CTRL__', 'CP_CONFIR', 'CP_ULTIMO', 'CP_RESUME', 'CP_SENAL_', 'CP_CUENTA', 'CP_ANULADO'] }),
  cierre: (d, desde) => informar(`Cierres de caja desde ${desde}`, casosCierre(d, desde)),
  proveedor: (d) => informar('Últimos 100 proveedores', casosAltaProveedor(d), { ignorar: ['PR_UPDATED', 'PR_ACTIVO'] }),
  saldo: (d, desde) => informar(`Saldos anteriores (AN) desde ${desde}`, casosSaldoAnterior(d, desde), { ignorar: ['DOC_PAGADO', 'DOC_HOWPAG', 'DOC_UPDATE'] }),
  articulo: (d) => informar('Últimos 300 artículos', casosAltaArticulo(d), { ignorar: ['AR_CANT', 'AR_CAN2', 'AR_CANI', 'AR_STOC', 'AR_UPDATED'] }),
  rubro: (d) => informar('Rubros y subrubros', casosRubro(d), { ignorar: ['RU_UPDATED', 'SUB_UPDATE'] }),
  cliente: (d) => informar('Últimos 300 clientes', casosAltaCliente(d), { ignorar: CLIENTE_DESPUES }),
}

const [carpeta, accion, desde = '2026-01-01'] = process.argv.slice(2)
if (!carpeta || (accion && !ACCIONES[accion])) {
  console.error(`Uso: node scripts/verificar.ts <carpeta del sistema> [${Object.keys(ACCIONES).join('|')}] [desde AAAA-MM-DD]`)
  process.exit(1)
}
const datos = new Datos(carpeta)
for (const [nombre, correr] of Object.entries(ACCIONES)) {
  if (accion && accion !== nombre) continue
  console.log(`\n== ${nombre}`)
  correr(datos, desde)
}
