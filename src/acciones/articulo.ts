// Alta y cambios de artículos, como los graba la ficha de artículos de sistema.exe (ARTICULOS.SCX, con los campos
// atados a la tabla). Deducido de los 2.922 artículos con datos:
//
//   - Los precios están en dólares. Se carga el costo (sin IVA) y tres márgenes de utilidad; cada lista es
//     costo × (1 + margen) × (1 + IVA): AR_LIS1 con AR_GANA, AR_LIS2 con AR_GAN1, AR_LIS3 con AR_GAN2. AR_PVEN es el
//     precio neto de la lista 1 (sin IVA). Todo con 4 decimales, como los campos.
//   - Código: el siguiente al último de la sucursal (índice AR_CODI = AR_SUCU + AR_CODI), Str(n, 6).
//   - Rubro, subrubro y sub-subrubro: Str(n, 3); proveedor: su cuenta (PR_SUCURS + Str(PR_CODIGO, 6)).
//   - El stock no se toca acá: lo mueven las ventas, las compras y los ajustes.

import type { Paso, Plan, Valor } from '../escritor/plan.ts'

/** Lo que define los precios de un artículo. Márgenes en %, IVA en % (21, 10.5, 0). */
export type Costos = { costo: number; margenes: [number, number, number]; iva: number }

/** Los márgenes que usa el local en todos los artículos. */
export const MARGENES: Costos['margenes'] = [30, 40, 20]

const r4 = (n: number) => Math.round(Number(n.toFixed(10)) * 1e4) / 1e4

/** Las listas y el precio neto que graba la ficha para esos costos. */
export function precios(c: Costos) {
  if (!(c.costo >= 0)) throw new Error('El costo no puede ser negativo')
  if (c.margenes.some((m) => !(m >= 0))) throw new Error('Los márgenes no pueden ser negativos')
  if (!(c.iva >= 0)) throw new Error('El IVA no puede ser negativo')
  const lista = (m: number) => r4(c.costo * (1 + m / 100) * (1 + c.iva / 100))
  return {
    AR_COST: r4(c.costo), AR_GANA: c.margenes[0], AR_GAN1: c.margenes[1], AR_GAN2: c.margenes[2], AR_IVA_: c.iva,
    AR_PVEN: r4(c.costo * (1 + c.margenes[0] / 100)), AR_LIS1: lista(c.margenes[0]), AR_LIS2: lista(c.margenes[1]), AR_LIS3: lista(c.margenes[2]),
  }
}

const str3 = (n: number | undefined) => (n === undefined ? '' : String(n).padStart(3))

/** Los datos de la ficha (sin precios). `proveedor`: la cuenta del proveedor en el sistema. */
export type FichaArticulo = {
  descripcion?: string
  rubro?: number
  subrubro?: number
  subsubrubro?: number | null
  proveedor?: string
  /** Código de barras (AR_PLU_). */
  barras?: string
  observacion?: string
}

function campos(f: FichaArticulo): Record<string, Valor> {
  const c: Record<string, Valor> = {}
  if (f.descripcion !== undefined) {
    if (!f.descripcion.trim()) throw new Error('Falta la descripción del artículo')
    c.AR_DESC = f.descripcion.trim().toUpperCase()
  }
  if (f.rubro !== undefined) c.AR_RUBR = str3(f.rubro)
  if (f.subrubro !== undefined) c.AR_SUBR = str3(f.subrubro)
  if (f.subsubrubro !== undefined) c.AR_SSUB = str3(f.subsubrubro ?? undefined)
  if (f.proveedor !== undefined) c.AR_PROV = f.proveedor
  if (f.barras !== undefined) c.AR_PLU_ = f.barras.trim()
  if (f.observacion !== undefined) c.AR_OBSE = f.observacion.trim()
  return c
}

export type EntradaAltaArticulo = { sucursal: string; ficha: FichaArticulo & { descripcion: string; rubro: number; subrubro: number }; costos: Costos }

export function planAltaArticulo(e: EntradaAltaArticulo): Plan {
  const pasos: Paso[] = [
    { tipo: 'siguiente', nombre: 'codigo', tabla: 'articulo', campo: 'AR_CODI', tag: 'AR_CODI', prefijo: e.sucursal },
    {
      tipo: 'alta', tabla: 'articulo',
      fila: {
        AR_SUCU: e.sucursal, AR_CODI: { contador: 'codigo', formato: { base: 10, largo: 6, relleno: ' ', prefijo: '' } },
        AR_TIPO: 'UN', AR_ACTIVO: 'S', AR_USA_: true, ...campos(e.ficha), ...precios(e.costos),
      },
    },
  ]
  return { accion: 'alta de artículo', pasos }
}

/** El artículo a cambiar: sucursal y código como están en la tabla (AR_CODI alineado a la derecha). */
export type ArticuloExistente = { sucursal: string; codigo: string }
const donde = (a: ArticuloExistente) => ({ AR_SUCU: a.sucursal, AR_CODI: a.codigo.trim().padStart(6) })

/** Cambia la ficha y, si vienen, los costos (las listas se recalculan como en la ficha). */
export function planCambioArticulo(a: ArticuloExistente, ficha: FichaArticulo, costos?: Costos): Plan {
  const c = { ...campos(ficha), ...(costos ? precios(costos) : {}) }
  if (!Object.keys(c).length) throw new Error('No hay nada para cambiar')
  return { accion: 'cambio de artículo', pasos: [{ tipo: 'cambio', tabla: 'articulo', donde: donde(a), campos: c }] }
}

/**
 * Actualización de precios de varios artículos: a cada uno, sus costos nuevos. Cambia el costo y las listas, no AR_PVEN:
 * ese lo recalcula solo la ficha al validar el margen, y en los datos 643 de 2.924 artículos tienen las listas al día
 * con un AR_PVEN viejo (nada lo lee: el precio de venta son las listas). histprec no es de esta acción: es una foto de
 * AR_PVEN de todos los artículos en algunas fechas (la última, 2026-01-20).
 */
export function planActualizarPrecios(cambios: (ArticuloExistente & { costos: Costos })[]): Plan {
  if (!cambios.length) throw new Error('No hay artículos para actualizar')
  if (new Set(cambios.map((x) => `${x.sucursal}|${x.codigo.trim()}`)).size !== cambios.length) throw new Error('Hay un artículo repetido')
  return {
    accion: `actualización de precios (${cambios.length} artículos)`,
    pasos: cambios.map((x) => {
      const { AR_PVEN: _, ...campos } = precios(x.costos)
      return { tipo: 'cambio' as const, tabla: 'articulo', donde: donde(x), campos }
    }),
  }
}
