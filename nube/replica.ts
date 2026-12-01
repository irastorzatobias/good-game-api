// La réplica: la misma API del local corriendo en un contenedor de Cloudflare (Dockerfile.replica), sobre las tablas
// que sube el local (src/nube/replica.ts → R2 "rep/…"). Con el local apagado el Worker le pasa las lecturas; responde
// igual que el local, hasta lo último que el local alcanzó a subir.
//
// El contenedor baja la réplica de este mismo Worker (/_nube/rep/…, con la clave compartida, como la API del local).
// Duerme a los SUENO de no recibir pedidos: no cuesta mientras el local está prendido.

import { Container } from '@cloudflare/containers'
import type { Env } from './sinLocal.ts'

const SUENO = '15m'

export class Replica extends Container<Env> {
  defaultPort = 8080
  sleepAfter = SUENO

  constructor(ctx: DurableObjectState<{}>, env: Env) {
    super(ctx, env)
    this.envVars = { GG_REPLICA_URL: env.REPLICA_URL, GG_REPLICA_CLAVE: env.CLAVE, PORT: '8080' }
  }
}
