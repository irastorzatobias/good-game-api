// La réplica: la misma API del local corriendo en un contenedor de Cloudflare (Dockerfile.replica), sobre las tablas
// que sube el local (src/nube/replica.ts → R2 "rep/…"). Con el local apagado el Worker le pasa las lecturas; responde
// igual que el local, hasta lo último que el local alcanzó a subir.
//
// El contenedor baja la réplica de este mismo Worker (/_nube/rep/…, con la clave compartida, como la API del local).
// Duerme a los SUENO de no recibir pedidos: no cuesta mientras el local está prendido.

import { Container } from '@cloudflare/containers'
import type { Env } from './sinLocal.ts'

const SUENO = '15m'
// Seguro por si SUENO no alcanza: cada TOPE_S, si en ese tiempo no hubo pedidos, se apaga a la fuerza. Cubre que el
// proceso no atienda SIGTERM y que la librería crea que hay un pedido en curso (lo cuenta hasta que se lee su cuerpo).
const TOPE_S = 30 * 60

export class Replica extends Container<Env> {
  defaultPort = 8080
  sleepAfter = SUENO
  private ultimoPedido = Date.now()

  constructor(ctx: DurableObjectState<{}>, env: Env) {
    super(ctx, env)
    this.envVars = { GG_REPLICA_URL: env.REPLICA_URL, GG_REPLICA_CLAVE: env.CLAVE, PORT: '8080' }
  }

  override async fetch(req: Request) {
    this.ultimoPedido = Date.now()
    return super.fetch(req)
  }

  override async onStart() {
    await this.schedule(TOPE_S, 'vigilar')
  }

  /** Lo llama la librería cada TOPE_S mientras el contenedor está prendido. */
  async vigilar() {
    if (!this.ctx.container?.running) return
    if (Date.now() - this.ultimoPedido >= TOPE_S * 1000) {
      console.log(`Réplica: ${TOPE_S / 60} min sin pedidos, se apaga (tope).`)
      await this.destroy()
      return
    }
    await this.schedule(TOPE_S, 'vigilar')
  }
}
