// En la réplica (el contenedor de la nube, con el local apagado): las sesiones abiertas mientras el local estaba
// apagado no están en la base de la app, porque las abrió el Worker (nube/sinLocal.ts) y las anotó en R2
// ("ses-off/<sha256 del token>" → carpeta del cliente, "adm-off/<sha256>" → usuario del panel). La réplica las busca
// ahí cuando no las conoce; al volver el local, se cargan en su base como cualquier pendiente.

import type { Sesiones } from '../http.ts'
import type { Deps } from '../dominio/deps.ts'
import { ClienteNube, type ConfigNube } from './cliente.ts'
import { sha256 } from './foto.ts'
import { clientesPorCarpeta } from './historial.ts'

// Un token que no está se vuelve a buscar recién después de esto (la app reintenta y no hay que pegarle a R2 cada vez).
const NO_ESTA_MS = 60 * 1000

export function sesionesSinLocal(d: Deps, cfg: ConfigNube): Sesiones {
  const nube = new ClienteNube(cfg)
  const halladas = new Map<string, string>()
  const faltan = new Map<string, number>()
  let clienteDe: ((carpeta: string) => string | undefined) | null = null

  async function buscar(prefijo: 'ses-off/' | 'adm-off/', token: string) {
    const clave = prefijo + sha256(token)
    const hallada = halladas.get(clave)
    if (hallada !== undefined) return hallada
    if (Date.now() - (faltan.get(clave) ?? 0) < NO_ESTA_MS) return undefined
    const v = (await nube.bajar(clave).catch(() => null))?.toString().trim()
    if (!v) return void faltan.set(clave, Date.now())
    halladas.set(clave, v)
    return v
  }

  return {
    async cliente(token) {
      const local = d.app.clienteDeSesion(token)
      if (local) return local
      const carpeta = await buscar('ses-off/', token)
      if (!carpeta) return undefined
      clienteDe ??= clientesPorCarpeta(d)
      return clienteDe(carpeta)
    },
    async admin(token) {
      return d.app.adminDeSesion(token) ?? (await buscar('adm-off/', token))
    },
  }
}
