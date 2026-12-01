// Formato de la réplica en R2: cada archivo partido en bloques de BLOQUE bytes, cada bloque comprimido y guardado por
// su hash ("rep/b/<sha256>"), y un manifiesto ("rep/manifiesto") que dice qué bloques arman cada archivo. Un cambio en
// un DBF (una venta) toca dos o tres bloques: es lo único que se vuelve a subir.

import { createHash } from 'node:crypto'

export const BLOQUE = 1024 * 1024
export const PREFIJO_BLOQUES = 'rep/b/'
export const MANIFIESTO = 'rep/manifiesto'

/** Nombre del archivo en la réplica ("sistema/docum.dbf", "app.db", "contenido.json") → tamaño y bloques en orden. */
export type Manifiesto = { fecha: string; version: string; archivos: Record<string, { tam: number; bloques: string[] }> }

export const hashBloque = (b: Buffer) => createHash('sha256').update(b).digest('hex')

/** Los bloques de un archivo leído entero. */
export function partir(datos: Buffer): { hash: string; datos: Buffer }[] {
  const r: { hash: string; datos: Buffer }[] = []
  for (let i = 0; i < datos.length; i += BLOQUE) {
    const b = datos.subarray(i, i + BLOQUE)
    r.push({ hash: hashBloque(b), datos: b })
  }
  return r
}
