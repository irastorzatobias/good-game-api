// Banco de pruebas de las acciones contra los datos reales del sistema (solo lee).
//
// Cada acción tiene su archivo en scripts/verificar/: para cada operación real del año que hizo sistema.exe, reconstruye
// la entrada que hubiera recibido la API, arma el plan y compara campo por campo lo que escribiría la API con lo que
// quedó escrito. Lo que difiere se agrupa por campo, con ejemplos.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Tabla, type Fila } from '../../src/dbf/tabla.ts'
import type { Alta } from '../../src/escritor/plan.ts'

export class Datos {
  private readonly archivos: Map<string, string>
  private readonly cache = new Map<string, Tabla>()

  constructor(carpeta: string) {
    this.archivos = new Map(readdirSync(carpeta).filter((f) => /\.dbf$/i.test(f)).map((f) => [f.replace(/\.dbf$/i, '').toLowerCase(), join(carpeta, f)]))
  }

  tabla(nombre: string): Tabla {
    let t = this.cache.get(nombre)
    if (!t) {
      const ruta = this.archivos.get(nombre)
      if (!ruta) throw new Error(`No está la tabla ${nombre}`)
      this.cache.set(nombre, (t = new Tabla(readFileSync(ruta), nombre)))
    }
    return t
  }

  /** Registros vigentes de `tabla` agrupados por el valor crudo de `campo`. */
  agrupar(tabla: string, campo: string): Map<string, Fila[]> {
    const t = this.tabla(tabla)
    const m = new Map<string, Fila[]>()
    for (let i = 0; i < t.cantidad; i++) {
      if (t.borrado(i)) continue
      const k = t.crudo(i, campo)
      if (!m.has(k)) m.set(k, [])
      m.get(k)!.push(t.fila(i))
    }
    return m
  }

  /** Registros vigentes que cumplen `filtro` (mirando valores crudos, sin decodificar todo el registro). */
  *filas(tabla: string, filtro: (crudo: (campo: string) => string) => boolean): Generator<Fila> {
    const t = this.tabla(tabla)
    for (let i = 0; i < t.cantidad; i++) if (!t.borrado(i) && filtro((c) => t.crudo(i, c))) yield t.fila(i)
  }
}

/** Un tramo del visor de for_pago (posiciones de FoxPro, desde 1), sin espacios alrededor. */
export const corte = (v: string, desde: number, largo: number) => v.slice(desde - 1, desde - 1 + largo).trim()
/** La fecha del visor de for_pago (dd/mm/aa en 53-60) como AAAA-MM-DD, o vacía. */
export const fechaVisor = (v: string) => {
  const f = corte(v, 53, 8)
  return /^\d\d\/\d\d\/\d\d$/.test(f) ? `20${f.slice(6, 8)}-${f.slice(3, 5)}-${f.slice(0, 2)}` : ''
}
/** El número de registro de una clave armada con la letra de la terminal + Str(RecNo(), 7). */
export const recno = (clave: unknown) => Number(String(clave).slice(1))

/** Un caso: lo que la API escribiría (`planeado`) frente a lo que escribió el sistema (`real`), registro a registro. */
export type Caso = { nombre: string; planeado: Alta[]; real: Fila[] }

export type Opciones = {
  /** Campos que no se comparan: estado posterior a la carga (pagado, anulado) que no escribe la acción. */
  ignorar?: string[]
}

const vacio = (v: unknown) => v === '' || v === null || v === 0 || v === false
// El lector de DBF devuelve el texto recortado; lo planeado lleva el relleno que escribe FoxPro.
const igual = (a: unknown, b: unknown) =>
  typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 0.005 : typeof a === 'string' && typeof b === 'string' ? a.trim() === b.trim() : a === b

/** Compara los casos e imprime el resultado. Devuelve el porcentaje de casos idénticos. */
export function informar(titulo: string, casos: Iterable<Caso | Error>, opciones: Opciones = {}) {
  const ignorar = new Set(opciones.ignorar ?? [])
  const fallas = new Map<string, { n: number; ejemplos: string[] }>()
  const fallar = (campo: string, ejemplo: string) => {
    const f = fallas.get(campo) ?? { n: 0, ejemplos: [] }
    f.n++
    if (f.ejemplos.length < 3) f.ejemplos.push(ejemplo)
    fallas.set(campo, f)
  }
  let total = 0
  let identicos = 0
  for (const c of casos) {
    total++
    if (c instanceof Error) {
      fallar('(no se pudo armar)', c.message)
      continue
    }
    let ok = c.planeado.length === c.real.length
    if (!ok) fallar('(cantidad de registros)', `${c.nombre}: API=${c.planeado.length} sistema=${c.real.length}`)
    c.planeado.forEach((p, n) => {
      const real = c.real[n]
      if (!real) return
      for (const [campo, valor] of Object.entries(real)) {
        if (ignorar.has(campo)) continue
        const esperado = campo in p.fila ? p.fila[campo] : null
        if (esperado === null ? !vacio(valor) : !igual(esperado, valor)) {
          ok = false
          fallar(`${p.tabla}.${campo}`, `${c.nombre}: API=${JSON.stringify(esperado)} sistema=${JSON.stringify(valor)}`)
        }
      }
    })
    if (ok) identicos++
  }
  const pct = total ? Math.round((identicos / total) * 1000) / 10 : 0
  console.log(`${titulo}: ${total}`)
  console.log(`Idénticos a lo que escribió el sistema: ${identicos} (${pct}%)`)
  for (const [campo, f] of [...fallas].sort((a, b) => b[1].n - a[1].n)) console.log(`  ${campo}: ${f.n} — ${f.ejemplos.join(' | ')}`)
  return pct
}

/** Ordena las altas como las compara el caso: primero las de `orden[0]`, después las de `orden[1]`... */
export const enOrden = (altas: Alta[], orden: string[]) => orden.flatMap((t) => altas.filter((a) => a.tabla === t))
