// Escribe planes en una copia del sistema desde Mac o Linux: el mismo script (scriptVfp) corre en el driver oficial
// de FoxPro (VFPOLEDB) dentro de un prefijo de wine, a través de windows/vfp-host.c. Es para probar todo local; en el
// local la API corre en Windows y usa EscritorVfp.
//
// El prefijo lo arma scripts/wine/preparar.sh (driver instalado y C:\gg\vfp-host.exe). La carpeta de datos se ve
// dentro de wine como C:\gg\datos (un enlace): con su ruta larga en Z: el driver no la abre.

import { execFile } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readlinkSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ESPERA_MS, resultado, type Escritor, type Resultado } from './escritor.ts'
import type { Plan } from './plan.ts'
import { scriptVfp } from './vfp.ts'

export class EscritorWine implements Escritor {
  readonly carpeta: string
  private readonly prefijo: string
  private readonly gg: string
  private cola: Promise<unknown> = Promise.resolve()
  private n = 0

  constructor(carpeta: string, prefijo: string) {
    this.carpeta = resolve(carpeta)
    this.prefijo = resolve(prefijo)
    this.gg = join(this.prefijo, 'drive_c', 'gg')
    if (!existsSync(join(this.gg, 'vfp-host.exe'))) {
      throw new Error(`El prefijo de wine ${this.prefijo} no está preparado: correr scripts/wine/preparar.sh`)
    }
    this.enlazarDatos()
    mkdirSync(join(this.gg, 'scripts'), { recursive: true })
  }

  /** C:\gg\datos apunta a la carpeta en la que se escribe. */
  private enlazarDatos() {
    const enlace = join(this.gg, 'datos')
    const st = lstatSync(enlace, { throwIfNoEntry: false })
    if (st) {
      if (!st.isSymbolicLink()) throw new Error(`${enlace} existe y no es un enlace: no se toca`)
      if (resolve(readlinkSync(enlace)) === this.carpeta) return
      unlinkSync(enlace)
    }
    symlinkSync(this.carpeta, enlace)
  }

  ejecutar(plan: Plan): Promise<Resultado> {
    const tarea = this.cola.then(async () => resultado(plan, await this.correr(scriptVfp(plan), plan.accion)))
    this.cola = tarea.catch(() => undefined)
    return tarea
  }

  private correr(script: string, accion: string): Promise<string> {
    const nombre = `${process.pid}-${++this.n}.prg`
    const archivo = join(this.gg, 'scripts', nombre)
    // El sistema guarda en Windows-1252: los caracteres del español son los mismos que en latin1.
    writeFileSync(archivo, script, 'latin1')
    return new Promise((resolver, rechazar) => {
      execFile(
        'wine',
        [join(this.gg, 'vfp-host.exe'), 'C:\\gg\\datos', `C:\\gg\\scripts\\${nombre}`],
        { env: { ...process.env, WINEPREFIX: this.prefijo, WINEDEBUG: '-all' }, timeout: ESPERA_MS, encoding: 'latin1' },
        (error, stdout) => {
          rmSync(archivo, { force: true })
          const linea = String(stdout).trim().split(/\r?\n/).pop() ?? ''
          if (linea.startsWith('OK:')) return resolver(linea.slice(3))
          if (linea.startsWith('ERR:')) return rechazar(new Error(`${accion}: ${linea.slice(4)}`))
          rechazar(new Error(`${accion}: el ayudante de wine no respondió${error ? ` (${error.message})` : ''}`))
        },
      )
    })
  }
}
