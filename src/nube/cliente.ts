// Pedidos al Worker de Cloudflare por /_nube/… con la clave compartida (config.json "nube"). Lo usan la copia para el
// local apagado (subida.ts) y la réplica (replica.ts, bajada.ts).

export type ConfigNube = { url: string; clave: string }
type Metodo = 'GET' | 'PUT' | 'DELETE'
const REINTENTOS = 3

export class ClienteNube {
  private readonly cfg: ConfigNube
  constructor(cfg: ConfigNube) {
    this.cfg = cfg
  }

  async pedir(metodo: Metodo, clave: string, cuerpo?: Buffer, tipo?: string) {
    const res = await this.conReintentos(() => fetch(`${this.cfg.url}/_nube/${clave}`, {
      method: metodo,
      headers: { 'X-Nube-Clave': this.cfg.clave, ...(tipo && { 'Content-Type': tipo }) },
      body: cuerpo && new Uint8Array(cuerpo),
      signal: AbortSignal.timeout(60_000),
    }))
    if (!res.ok) throw new Error(`${metodo} ${clave}: ${res.status} ${await res.text().catch(() => '')}`.trim())
    return res
  }

  /** Un corte de red (la conexión del local) se reintenta un par de veces; una respuesta con error, no. */
  private async conReintentos(f: () => Promise<Response>) {
    for (let intento = 1; ; intento++) {
      try {
        return await f()
      } catch (e) {
        if (intento === REINTENTOS) throw e
        await new Promise((r) => setTimeout(r, 1000 * intento))
      }
    }
  }

  async json<T>(clave: string): Promise<T> {
    return (await (await this.pedir('GET', clave)).json()) as T
  }

  /** Una pieza, o null si no existe. */
  async bajar(clave: string): Promise<Buffer | null> {
    const res = await this.conReintentos(() => fetch(`${this.cfg.url}/_nube/${clave}`, { headers: { 'X-Nube-Clave': this.cfg.clave }, signal: AbortSignal.timeout(60_000) }))
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`GET ${clave}: ${res.status}`)
    return Buffer.from(await res.arrayBuffer())
  }
}
