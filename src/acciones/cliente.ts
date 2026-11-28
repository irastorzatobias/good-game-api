// Alta y modificación de clientes como las graba el ABM de clientes de sistema.exe (código descifrado: CLIENTES,
// cmdAdd.Click).
//
// Alta: código = el último de la sucursal + 1 (índice CLI_CODIGO: Seek del prefijo siguiente y Skip -1), escrito como
// sucursal + Str(n, 6); condición de venta "3"; condición de IVA obligatoria. El resto lo completa el usuario en la ficha. La localidad sale de
// pueblos (PB_CODI → CLI_CODLOC, nombre, código postal y característica telefónica) y la provincia de provinc.
// Los clientes nuevos guardan el DNI en CLI_CUIT__ (CLI_DNI_ quedó de versiones viejas).
// Modificación: los campos de la ficha, sobre el registro del cliente.

import type { Plan, Valor } from '../escritor/plan.ts'

export type Localidad = { codigo: number; nombre: string; provincia: string; postal: string; caracteristica: string }

/** Datos de la ficha que la API deja cargar. Todos opcionales en una modificación; en el alta, nombre es obligatorio. */
export type FichaCliente = {
  nombre?: string
  fantasia?: string
  direccion?: string
  barrio?: string
  /** CUIT (11 dígitos) o DNI. */
  documento?: string
  /** condiva.CONDNRO: 1 responsable inscripto, 3 consumidor final, 4 exento, 6 monotributo... */
  tipoIva?: number
  telefono?: string
  celular?: string
  email?: string
  localidad?: Localidad
}

function campos(f: FichaCliente): Record<string, Valor> {
  const c: Record<string, Valor> = {}
  // El largo de cada campo lo controla el escritor contra la tabla.
  const texto = (campo: string, v: string | undefined, mayus = false) => {
    if (v === undefined) return
    const t = v.trim()
    c[campo] = mayus ? t.toUpperCase() : t
  }
  texto('CLI_NOMBRE', f.nombre, true)
  texto('CLI_FANTAS', f.fantasia, true)
  texto('CLI_DIRECC', f.direccion, true)
  texto('CLI_BARRIO', f.barrio, true)
  if (f.documento !== undefined) {
    const d = f.documento.replace(/\D/g, '')
    if (d && (d.length < 7 || d.length > 11)) throw new Error('El documento tiene que tener de 7 a 11 dígitos')
    c.CLI_CUIT__ = d
  }
  if (f.tipoIva !== undefined) {
    if (!Number.isInteger(f.tipoIva) || f.tipoIva < 1 || f.tipoIva > 6) throw new Error('Tipo de IVA inválido')
    c.CLI_TIPIVA = f.tipoIva
  }
  texto('CLI_TELEFO', f.telefono)
  texto('CLI_CELULA', f.celular)
  texto('CLI_EMAIL_', f.email)
  if (f.localidad) {
    c.CLI_CODLOC = f.localidad.codigo
    // Tal cual está en pueblos (hay localidades en minúscula).
    c.CLI_LOCALI = f.localidad.nombre
    c.CLI_PROVIN = f.localidad.provincia
    c.CLI_CPOST = f.localidad.postal
    c.CLI_TELCAR = f.localidad.caracteristica
  }
  return c
}

export function planAltaCliente(f: FichaCliente, sucursal: string): Plan {
  if (!f.nombre?.trim()) throw new Error('Falta el nombre del cliente')
  if (!f.localidad) throw new Error('Falta la localidad del cliente')
  // Obligatoria en la ficha de sistema.exe: sin ella el ABM muestra otra condición y marca el CUIT como inválido.
  if (f.tipoIva === undefined) throw new Error('Falta la condición de IVA del cliente')
  return {
    accion: 'alta de cliente',
    pasos: [
      { tipo: 'siguiente', nombre: 'codigo', tabla: 'clientes', campo: 'CLI_CODIGO', tag: 'CLI_CODIGO', prefijo: sucursal },
      {
        tipo: 'alta',
        tabla: 'clientes',
        fila: { CLI_CODIGO: { contador: 'codigo', formato: { base: 10, largo: 6, relleno: ' ', prefijo: sucursal } }, CLI_CNDVTA: '3', ...campos(f) },
      },
    ],
  }
}

/** `codigo`: CLI_CODIGO tal cual ("1 27381"). */
export function planCambioCliente(codigo: string, f: FichaCliente): Plan {
  const c = campos(f)
  if (!Object.keys(c).length) throw new Error('No hay nada que cambiar')
  if ('CLI_NOMBRE' in c && !c.CLI_NOMBRE) throw new Error('El nombre no puede quedar vacío')
  return { accion: 'modificación de cliente', pasos: [{ tipo: 'cambio', tabla: 'clientes', donde: { CLI_CODIGO: codigo }, campos: c }] }
}
