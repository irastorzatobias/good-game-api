// Cotización del dólar: sistema.exe agrega un registro a dolar_cotiz con fecha, hora y valor. Los precios de los
// artículos están en dólares, así que no se tocan: la API ya toma siempre la última cotización.

import type { Plan } from '../escritor/plan.ts'

export type EntradaCotizacion = { fecha: string; hora: string; cotizacion: number }

export function planCotizacion(e: EntradaCotizacion): Plan {
  if (!(e.cotizacion > 0)) throw new Error('La cotización tiene que ser mayor que cero')
  if (!/^\d{2}:\d{2}$/.test(e.hora)) throw new Error(`Hora inválida: ${e.hora}`)
  return { accion: 'cotización del dólar', pasos: [{ tipo: 'alta', tabla: 'dolar_cotiz', fila: { DC_FECHA_: { fecha: e.fecha }, DC_HORA__: e.hora, DC_COTIZA: e.cotizacion } }] }
}
