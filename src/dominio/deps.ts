import type { ArchivoContenido } from '../app/contenido.ts'
import type { AppStore } from '../app/store.ts'
import type { Consultas } from '../sistema/consultas.ts'
import type { ArchivoPdfs } from '../sistema/pdfs.ts'
import type { Escritura } from './escritura/comun.ts'
import type { ConfigNube } from '../nube/cliente.ts'
import type { Sistema } from '../sistema/sistema.ts'

/**
 * Las fuentes: el sistema y sus PDFs, la base propia de la app y el contenido que edita el local. `escritura` es
 * dónde puede escribir la API en el sistema; null si esta instalación no escribe. `enLaNube`: el Worker donde espera lo
 * hecho con el local apagado (para mostrarlo en el panel); null sin nube.
 */
export type Deps = {
  sistema: Consultas; pdfs: ArchivoPdfs | null; app: AppStore; contenido: ArchivoContenido; escritura: Escritura | null
  enLaNube: ConfigNube | null
  /** Lo que leen las consultas del panel: la carpeta en la que escribe, o la del sistema si esta instalación no escribe. */
  lectura: { sistema: Sistema; sucursal: string }
}
