// Rubros y subrubros de los artículos (rubros.DBF, subrubro.DBF): alta y cambio de nombre.
//
//   - Subrubro (código descifrado del formulario): Seek RU_CODIGO + "999" por el índice SUB_CODIGO
//     (SUB_RUBRO_ + SUB_CODIGO), Skip -1, el último subrubro de ese rubro + 1; SUB_RUBRO_ el rubro, SUB_CODIGO
//     Str(n, 3) y el nombre que se tipea.
//   - Rubro: el formulario no se pudo leer. Mismo patrón que el resto de los maestros sin contador: el último por el índice
//     RU_CODIGO + 1, en Str(n, 3). Los 16 rubros van del 1 al 16 sin huecos.
//
// El escritor numera contando los registros borrados (SET DELETED OFF): hay artículos que siguen apuntando a subrubros
// borrados (rubro 2, subrubros 17 a 21), así que reusar ese número los pasaría en silencio al subrubro nuevo.
//
// Los sub-subrubros no se tocan: los que hay son todos "GOOD GAME" (código 1), un relleno.

import type { Formato, Plan } from '../escritor/plan.ts'
import { recorte } from './valores.ts'

const CODIGO: Formato = { base: 10, largo: 3, relleno: ' ', prefijo: '' }
/** Los códigos de rubro y subrubro van como Str(n, 3). */
export const str3 = (n: number) => String(n).padStart(3)

function nombre(s: string) {
  const n = s.trim().toUpperCase()
  if (!n) throw new Error('Falta el nombre')
  return recorte(n, 20)
}
function codigo(n: number) {
  if (!Number.isInteger(n) || n < 1 || n > 999) throw new Error(`Código inválido: ${n}`)
  return str3(n)
}

export function planAltaRubro(descripcion: string): Plan {
  return {
    accion: `alta de rubro ${descripcion.trim()}`,
    pasos: [
      { tipo: 'siguiente', nombre: 'codigo', tabla: 'rubros', campo: 'RU_CODIGO', tag: 'RU_CODIGO' },
      { tipo: 'alta', tabla: 'rubros', fila: { RU_CODIGO: { contador: 'codigo', formato: CODIGO }, RU_DESCRI: nombre(descripcion) } },
    ],
  }
}

export function planAltaSubrubro(rubro: number, descripcion: string): Plan {
  const r = codigo(rubro)
  return {
    accion: `alta de subrubro ${descripcion.trim()} en el rubro ${rubro}`,
    pasos: [
      { tipo: 'siguiente', nombre: 'codigo', tabla: 'subrubro', campo: 'SUB_CODIGO', tag: 'SUB_CODIGO', prefijo: r },
      { tipo: 'alta', tabla: 'subrubro', fila: { SUB_RUBRO_: r, SUB_CODIGO: { contador: 'codigo', formato: CODIGO }, SUB_DESCRI: nombre(descripcion) } },
    ],
  }
}

export function planCambioRubro(rubro: number, descripcion: string): Plan {
  return {
    accion: `rubro ${rubro}: ${descripcion.trim()}`,
    pasos: [{ tipo: 'cambio', tabla: 'rubros', donde: { RU_CODIGO: codigo(rubro) }, campos: { RU_DESCRI: nombre(descripcion) } }],
  }
}

export function planCambioSubrubro(rubro: number, subrubro: number, descripcion: string): Plan {
  return {
    accion: `subrubro ${rubro}-${subrubro}: ${descripcion.trim()}`,
    pasos: [{ tipo: 'cambio', tabla: 'subrubro', donde: { SUB_RUBRO_: codigo(rubro), SUB_CODIGO: codigo(subrubro) }, campos: { SUB_DESCRI: nombre(descripcion) } }],
  }
}
