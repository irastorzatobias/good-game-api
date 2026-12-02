// Bajada de la réplica (en el contenedor de Cloudflare): arma en `carpeta` los archivos que subió el local
// (replica.ts) y los mantiene al día. La API de la réplica lee esa carpeta como si fuera la del local.
//
// Cada archivo se escribe aparte y se renombra: la API nunca lee uno a medio armar, y como cambian fecha y tamaño,
// lo relee sola (Sistema y ArchivoContenido miran la firma). La base de la app es distinta: SQLite la tiene abierta,
// así que cada versión va a un archivo nuevo y `onBase` le pasa la ruta a quien la abre.

import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { hashBloque, MANIFIESTO, PREFIJO_BLOQUES, type Manifiesto } from './bloques.ts'
import { ClienteNube, type ConfigNube } from './cliente.ts'

const CADA_MS = 60 * 1000
const EN_PARALELO = 8

export class BajadaReplica {
  private readonly nube: ClienteNube
  private readonly carpeta: string
  // Bloques ya bajados (por hash): un archivo que cambió reusa los que no cambiaron.
  private bloques = new Map<string, Buffer>()
  private actual: Manifiesto | null = null
  private versionBase = 0

  constructor(cfg: ConfigNube, carpeta: string) {
    this.nube = new ClienteNube(cfg)
    this.carpeta = carpeta
  }

  /** Fecha de los datos que está sirviendo (la del manifiesto). */
  get fecha() {
    return this.actual?.fecha ?? null
  }

  /** Trae el último manifiesto y rearma lo que cambió. Devuelve la ruta de la base si cambió, si no null. */
  async actualizar(): Promise<{ base: string | null; cambiados: number }> {
    const crudo = await this.nube.bajar(MANIFIESTO)
    if (!crudo) throw new Error('Todavía no hay réplica en la nube (el local no subió nada).')
    const m = JSON.parse(crudo.toString()) as Manifiesto
    let base: string | null = null
    let cambiados = 0
    for (const [nombre, a] of Object.entries(m.archivos)) {
      const antes = this.actual?.archivos[nombre]
      if (antes && antes.tam === a.tam && antes.bloques.join() === a.bloques.join()) continue
      const datos = await this.armar(a.bloques)
      if (datos.length !== a.tam) throw new Error(`${nombre}: se armaron ${datos.length} bytes de ${a.tam}`)
      const destino = nombre === 'app.db' ? join(this.carpeta, `app-${++this.versionBase}.db`) : join(this.carpeta, nombre)
      mkdirSync(dirname(destino), { recursive: true })
      writeFileSync(`${destino}.tmp`, datos)
      renameSync(`${destino}.tmp`, destino)
      if (nombre === 'app.db') base = destino
      cambiados++
    }
    // Lo que salió del manifiesto se borra también de la carpeta.
    for (const nombre of Object.keys(this.actual?.archivos ?? {})) {
      if (!(nombre in m.archivos) && nombre !== 'app.db') rmSync(join(this.carpeta, nombre), { force: true })
    }
    // Los bloques que ya no usa ningún archivo se sueltan.
    const usados = new Set(Object.values(m.archivos).flatMap((a) => a.bloques))
    for (const h of this.bloques.keys()) if (!usados.has(h)) this.bloques.delete(h)
    this.actual = m
    return { base, cambiados }
  }

  private async armar(hashes: string[]) {
    const faltan = [...new Set(hashes.filter((h) => !this.bloques.has(h)))]
    for (let i = 0; i < faltan.length; i += EN_PARALELO) {
      await Promise.all(faltan.slice(i, i + EN_PARALELO).map(async (h) => {
        const gz = await this.nube.bajar(PREFIJO_BLOQUES + h)
        if (!gz) throw new Error(`Falta el bloque ${h} (el local está subiendo una versión nueva)`)
        const b = gunzipSync(gz)
        if (hashBloque(b) !== h) throw new Error(`El bloque ${h} llegó dañado`)
        this.bloques.set(h, b)
      }))
    }
    return Buffer.concat(hashes.map((h) => this.bloques.get(h)!))
  }

  /**
   * Cada CADA_MS, lo nuevo. `onBase` recibe la base nueva cuando cambia (y cierra la que tenía); la anterior se borra
   * después. Un fallo se avisa y se reintenta en la próxima vuelta: mientras tanto se sirve lo último que se armó.
   */
  seguir(baseInicial: string, onBase: (ruta: string) => void) {
    let anterior = baseInicial
    setInterval(async () => {
      try {
        const r = await this.actualizar()
        if (r.base) {
          onBase(r.base)
          rmSync(anterior, { force: true })
          anterior = r.base
        }
        if (r.cambiados) console.log(`Réplica: ${r.cambiados} archivos al día (${this.fecha}).`)
      } catch (e) {
        console.error(`Réplica: no se pudo actualizar (${(e as Error).message})`)
      }
    }, CADA_MS)
  }
}
