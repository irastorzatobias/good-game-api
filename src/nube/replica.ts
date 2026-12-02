// Subida de la réplica: las tablas del sistema que lee la API, la base de la app y contenido.json, para que la misma
// API corra en la nube (un contenedor de Cloudflare, bajada.ts) cuando el local está apagado. Formato en bloques.ts.
//
// Cada CADA_MS: los archivos que cambiaron (fecha o tamaño) se releen y se suben solo los bloques nuevos; al final, el
// manifiesto. Los bloques que ya nadie usa se borran una pasada después (un contenedor puede estar bajando el
// manifiesto anterior).

import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import type { AppStore } from '../app/store.ts'
import type { Sistema } from '../sistema/sistema.ts'
import { VERSION } from '../version.ts'
import { MANIFIESTO, partir, PREFIJO_BLOQUES, type Manifiesto } from './bloques.ts'
import { ClienteNube, type ConfigNube } from './cliente.ts'

const CADA_MS = 90 * 1000
const EN_PARALELO = 4

type Fuente = { nombre: string; ruta: () => string; despues?: () => void }

export class SubidaReplica {
  private readonly nube: ClienteNube
  // Lo que ya está arriba. Al arrancar se lee de R2: reiniciar la API no vuelve a subir nada.
  private arriba: Set<string> | null = null
  private ultimas = new Map<string, { firma: string; tam: number; bloques: string[] }>()
  private manifiestoAnterior = new Set<string>()
  private ultimoJson = ''
  private readonly fuentes: Fuente[]

  constructor(cfg: ConfigNube, tablas: Sistema, app: AppStore, contenido: string) {
    this.nube = new ClienteNube(cfg)
    const tmp = mkdtempSync(join(tmpdir(), 'gg-replica-'))
    const copiaApp = join(tmp, 'app.db')
    this.fuentes = [
      ...tablas.rutas().map(({ tabla, ruta }) => ({ nombre: `sistema/${tabla}.dbf`, ruta: () => ruta })),
      // La base se copia entera en cada pasada (VACUUM INTO, consistente aunque la API esté atendiendo); es chica.
      // La carpeta temporal se vuelve a crear si hace falta: Windows limpia TEMP y la API puede correr semanas.
      { nombre: 'app.db', ruta: () => (mkdirSync(tmp, { recursive: true }), rmSync(copiaApp, { force: true }), app.copiarA(copiaApp), copiaApp), despues: () => rmSync(copiaApp, { force: true }) },
      { nombre: 'contenido.json', ruta: () => contenido },
    ]
  }

  /** Una pasada. Devuelve cuántos bloques se subieron y cuántos se borraron. */
  async pasada() {
    if (!this.arriba) {
      // Las dos lecturas o ninguna: si la segunda falla, la próxima pasada vuelve a empezar por acá.
      const lista = await this.nube.json<string[]>(`_lista?prefijo=${encodeURIComponent(PREFIJO_BLOQUES)}`)
      const previo = await this.nube.bajar(MANIFIESTO)
      if (previo) this.manifiestoAnterior = new Set(Object.values((JSON.parse(previo.toString()) as Manifiesto).archivos).flatMap((a) => a.bloques))
      this.arriba = new Set(lista.map((c) => c.slice(PREFIJO_BLOQUES.length)))
    }
    const arriba = this.arriba
    const archivos: Manifiesto['archivos'] = {}
    let subidos = 0
    for (const f of this.fuentes) {
      const ruta = f.ruta()
      try {
        const previa = this.ultimas.get(f.nombre)
        let firma: string
        let datos: Buffer
        try {
          const st = statSync(ruta)
          firma = `${st.mtimeMs}:${st.size}`
          if (previa?.firma === firma && f.nombre !== 'app.db') {
            archivos[f.nombre] = { tam: previa.tam, bloques: previa.bloques }
            continue
          }
          datos = await readFile(ruta)
        } catch (e) {
          // Una tabla abierta en exclusivo (un reindexado) no corta la pasada: queda la última versión que se subió.
          if (f.nombre === 'app.db' || f.nombre === 'contenido.json') throw e
          if (previa) archivos[f.nombre] = { tam: previa.tam, bloques: previa.bloques }
          else console.error(`Réplica en la nube: no se pudo leer ${f.nombre} (${(e as Error).message})`)
          continue
        }
        const bloques = partir(datos)
        const nuevos = bloques.filter((b) => !arriba.has(b.hash))
        for (let i = 0; i < nuevos.length; i += EN_PARALELO) {
          await Promise.all(nuevos.slice(i, i + EN_PARALELO).map(async (b) => {
            await this.nube.pedir('PUT', PREFIJO_BLOQUES + b.hash, gzipSync(b.datos), 'application/gzip')
            arriba.add(b.hash)
          }))
          await new Promise(setImmediate)
        }
        subidos += nuevos.length
        const entrada = { tam: datos.length, bloques: bloques.map((b) => b.hash) }
        this.ultimas.set(f.nombre, { firma, ...entrada })
        archivos[f.nombre] = entrada
      } finally {
        f.despues?.()
      }
    }

    // El manifiesto se sube solo si cambió algo: su fecha es la de la última vez que cambiaron los datos.
    const json = JSON.stringify(archivos)
    if (json !== this.ultimoJson) {
      const m: Manifiesto = { fecha: new Date().toISOString(), version: VERSION, archivos }
      await this.nube.pedir('PUT', MANIFIESTO, Buffer.from(JSON.stringify(m)), 'application/json')
      this.ultimoJson = json
    }

    // Se borran los bloques que no usan ni este manifiesto ni el anterior.
    const usados = new Set(Object.values(archivos).flatMap((a) => a.bloques))
    let borrados = 0
    for (const h of [...arriba]) {
      if (usados.has(h) || this.manifiestoAnterior.has(h)) continue
      await this.nube.pedir('DELETE', PREFIJO_BLOQUES + h)
      arriba.delete(h)
      borrados++
    }
    this.manifiestoAnterior = usados
    return { subidos, borrados }
  }

  /** Mientras la API corre: una pasada al arrancar y otra cada CADA_MS. Un fallo se avisa y no corta la API. */
  seguir() {
    let corriendo = false
    const pasada = async () => {
      if (corriendo) return
      corriendo = true
      try {
        const t = Date.now()
        const r = await this.pasada()
        if (r.subidos || r.borrados) console.log(`Réplica en la nube: ${r.subidos} bloques subidos, ${r.borrados} borrados (${Math.round((Date.now() - t) / 1000)} s).`)
      } catch (e) {
        console.error(`No se pudo actualizar la réplica en la nube: ${(e as Error).message}`)
      } finally {
        corriendo = false
      }
    }
    void pasada()
    setInterval(pasada, CADA_MS).unref()
  }
}
