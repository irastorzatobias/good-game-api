import { AsyncLocalStorage } from 'node:async_hooks'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { Tabla } from '../dbf/tabla.ts'

/** Las tablas que la API lee siempre (tienen que estar para que la carpeta sea la del sistema). Las demás se leen igual. */
export const TABLAS = ['clientes', 'articulo', 'docum', 'doccuer', 'doctexto', 'tipodocu', 'rubros', 'dolar_cotiz',
  'ord_repa', 'equipos', 'producto', 'tecnicos', 'ord_status', 'ord_fact', 'or_mater'] as const
export type NombreTabla = (typeof TABLAS)[number]

/**
 * Tablas que no se copian fuera del local: las claves de los usuarios de sistema.exe, con cualquier nombre que tengan
 * ("_password", "_password - copia"...) y las de usuarios (appuser, foxuser).
 */
const noSale = (tabla: string) => /pass|clave|user/i.test(tabla)

export class SistemaOcupado extends Error {}

/**
 * Acceso de solo lectura a las tablas de Sistema_Local. Cada tabla se relee cuando FoxPro la modifica
 * (cambia fecha o tamaño del archivo); entre cambios se sirve de memoria.
 */
export class Sistema {
  private readonly archivos = new Map<string, string>()
  private readonly cache = new Map<string, { firma: string; tabla: Tabla }>()
  private readonly fijas = new AsyncLocalStorage<{ tablas: Map<string, Tabla>; calculos: Map<string, unknown> }>()
  private readonly derivados = new WeakMap<Tabla, Map<string, unknown>>()
  readonly carpeta: string

  constructor(carpeta: string) {
    this.carpeta = carpeta
    // El sistema mezcla mayúsculas (clientes.DBF, ORD_FACT.DBF): se busca sin distinguirlas.
    if (!existsSync(carpeta)) throw new Error(`No existe la carpeta ${carpeta}.`)
    for (const f of readdirSync(carpeta)) {
      const m = f.match(/^(.*)\.dbf$/i)
      if (m) this.archivos.set(m[1].toLowerCase(), join(carpeta, f))
    }
    const faltan = TABLAS.filter((t) => !this.archivos.has(t))
    if (faltan.length) throw new Error(`${carpeta} no es la carpeta del sistema: faltan ${faltan.join(', ')}.`)
  }

  /**
   * Corre `f` sobre una foto del sistema: cada tabla queda como estaba la primera vez que la pidió y lo calculado con
   * `porFoto` se calcula una sola vez. Un trabajo largo (la copia en la nube recorre todos los clientes) no relee ni
   * reindexa una tabla cada vez que FoxPro la toca, ni repite por cliente lo que es igual para todos.
   */
  fijo<T>(f: () => T): T {
    return this.fijas.run({ tablas: new Map(), calculos: new Map() }, f)
  }

  /** Dentro de `fijo`, `calcular` corre una vez por clave; fuera, cada vez. */
  porFoto<T>(clave: string, calcular: () => T): T {
    const calculos = this.fijas.getStore()?.calculos
    if (!calculos) return calcular()
    if (!calculos.has(clave)) calculos.set(clave, calcular())
    return calculos.get(clave) as T
  }

  tabla(nombre: NombreTabla | (string & {})): Tabla {
    const tablas = this.fijas.getStore()?.tablas
    const fija = tablas?.get(nombre)
    if (fija) return fija
    const tabla = this.leer(nombre)
    tablas?.set(nombre, tabla)
    return tabla
  }

  /**
   * El archivo de cada tabla de la carpeta, para la réplica en la nube: todas (la réplica atiende las mismas consultas
   * que el local, y cada una lee las suyas), menos las claves de los usuarios del sistema, que nunca salen del local.
   */
  rutas(): { tabla: string; ruta: string }[] {
    return [...this.archivos].filter(([tabla]) => !noSale(tabla)).map(([tabla, ruta]) => ({ tabla, ruta }))
  }

  private leer(nombre: string): Tabla {
    const ruta = this.archivos.get(nombre)
    if (!ruta) throw new Error(`No está la tabla ${nombre} en ${this.carpeta}`)
    const previa = this.cache.get(nombre)
    try {
      const st = statSync(ruta)
      const firma = `${st.mtimeMs}:${st.size}`
      if (previa?.firma === firma) return previa.tabla
      const tabla = new Tabla(readFileSync(ruta), nombre)
      this.cache.set(nombre, { firma, tabla })
      return tabla
    } catch (e) {
      // Abierta en exclusivo (un reindexado, un pack): se sirve la última lectura si la hay.
      if (previa) return previa.tabla
      throw new SistemaOcupado(`No se pudo leer ${nombre}: ${(e as Error).message}`)
    }
  }

  /** Resultado calculado sobre una tabla (un índice, una lista filtrada) que se recalcula solo cuando la tabla cambia. */
  derivado<T>(nombre: NombreTabla | (string & {}), clave: string, calcular: (t: Tabla) => T): T {
    const tabla = this.tabla(nombre)
    let m = this.derivados.get(tabla)
    if (!m) this.derivados.set(tabla, (m = new Map()))
    if (!m.has(clave)) m.set(clave, calcular(tabla))
    return m.get(clave) as T
  }
}
