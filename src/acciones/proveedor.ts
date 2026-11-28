// Alta y modificación de proveedores como las graba el ABM de proveedores de sistema.exe (código descifrado:
// cmdAdd.Click y la elección de localidad).
//
// Alta: código = el último de la sucursal + 1 (índice PR_CODIGO = PR_SUCURS + Str(PR_CODIGO, 6): Seek del prefijo
// siguiente y Skip -1); PR_CLASPRO "P". La cuenta del proveedor en los comprobantes es PR_SUCURS + Str(PR_CODIGO, 6).
// Localidad: de pueblos (PB_CODI → PR_CODLOC; nombre, código postal y característica) y la provincia de provinc.

import type { Plan, Valor } from '../escritor/plan.ts'
import type { Localidad } from './cliente.ts'

export type FichaProveedor = {
  nombre?: string
  fantasia?: string
  direccion?: string
  barrio?: string
  telefono?: string
  email?: string
  /** condiva.CONDNRO: 1 responsable inscripto, 4 exento, 6 monotributo... */
  tipoIva?: number
  cuit?: string
  /** Ingresos brutos: I inscripto, N no inscripto, E exento; y el número. */
  condicionIb?: 'I' | 'N' | 'E'
  ingresosBrutos?: string
  localidad?: Localidad
}

function campos(f: FichaProveedor): Record<string, Valor> {
  const c: Record<string, Valor> = {}
  // El largo de cada campo lo controla el escritor contra la tabla; la localidad se recorta como FoxPro.
  const texto = (campo: string, v: string | undefined, mayus = false) => {
    if (v === undefined) return
    const t = v.trim()
    c[campo] = mayus ? t.toUpperCase() : t
  }
  texto('PR_NOMBRE', f.nombre, true)
  texto('PR_FANTAS', f.fantasia, true)
  texto('PR_DIRECC', f.direccion, true)
  texto('PR_BARRIO', f.barrio, true)
  texto('PR_TELEFO', f.telefono)
  texto('PR_E_MAIL', f.email)
  if (f.cuit !== undefined) {
    const d = f.cuit.replace(/\D/g, '')
    if (d && d.length !== 11) throw new Error('El CUIT tiene que tener 11 dígitos')
    c.PR_CUIT__ = d
  }
  if (f.tipoIva !== undefined) {
    if (!Number.isInteger(f.tipoIva) || f.tipoIva < 1 || f.tipoIva > 6) throw new Error('Condición de IVA inválida')
    c.PR_CODIVA = f.tipoIva
  }
  if (f.condicionIb !== undefined) c.PR_COND_IB = f.condicionIb
  if (f.ingresosBrutos !== undefined) c.PR_INGB = f.ingresosBrutos.replace(/\s/g, '')
  if (f.localidad) {
    c.PR_CODLOC = f.localidad.codigo
    c.PR_LOCALI = f.localidad.nombre.slice(0, 20)
    c.PR_POSTAL_ = f.localidad.postal.slice(0, 5)
    c.PR_PROVIN = f.localidad.provincia.slice(0, 20)
    c.PR_CARATEL = f.localidad.caracteristica.slice(0, 5)
  }
  return c
}

export function planAltaProveedor(f: FichaProveedor, sucursal: string): Plan {
  if (!f.nombre?.trim()) throw new Error('Falta el nombre del proveedor')
  return {
    accion: 'alta de proveedor',
    pasos: [
      { tipo: 'siguiente', nombre: 'codigo', tabla: 'proveedo', campo: 'PR_CODIGO', tag: 'PR_CODIGO', prefijo: sucursal },
      { tipo: 'alta', tabla: 'proveedo', fila: { PR_SUCURS: sucursal, PR_CODIGO: { contador: 'codigo' }, PR_CLASPRO: 'P', ...campos(f) } },
    ],
  }
}

/** `cuenta`: PR_SUCURS + Str(PR_CODIGO, 6), como en docum. */
export function planCambioProveedor(cuenta: string, f: FichaProveedor): Plan {
  const c = campos(f)
  if (!Object.keys(c).length) throw new Error('No hay nada que cambiar')
  if ('PR_NOMBRE' in c && !c.PR_NOMBRE) throw new Error('El nombre no puede quedar vacío')
  return {
    accion: 'modificación de proveedor',
    pasos: [{ tipo: 'cambio', tabla: 'proveedo', donde: { PR_SUCURS: cuenta.slice(0, 1), PR_CODIGO: Number(cuenta.slice(1)) }, campos: c }],
  }
}
