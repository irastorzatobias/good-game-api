// Datos propios de la app, que no existen en el sistema y no se pueden escribir en sus DBF
// (FoxPro no se entera y los índices CDX quedan desfasados): claves, sesiones, preferencias,
// puntos que no salen de un comprobante, cupones, mensajes, respuestas a presupuestos, solicitudes, notas de venta y
// reservas.
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { verificador } from './verificador.ts'
import { DatabaseSync } from 'node:sqlite'

const ESQUEMA = `
CREATE TABLE IF NOT EXISTS accesos (cliente TEXT PRIMARY KEY, hash TEXT NOT NULL, creado TEXT NOT NULL, actualizado TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sesiones (token TEXT PRIMARY KEY, cliente TEXT NOT NULL, creada TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS admins (usuario TEXT PRIMARY KEY, hash TEXT NOT NULL, creado TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sesiones_admin (token TEXT PRIMARY KEY, usuario TEXT NOT NULL, creada TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS prefs (cliente TEXT PRIMARY KEY, foto TEXT, notificaciones INTEGER NOT NULL, avisos_servicio INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS puntos (id TEXT PRIMARY KEY, cliente TEXT NOT NULL, fecha TEXT NOT NULL, detalle TEXT NOT NULL, puntos INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS cupones (codigo TEXT PRIMARY KEY, cliente TEXT NOT NULL, premio TEXT NOT NULL, fecha TEXT NOT NULL, vence TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mensajes (id INTEGER PRIMARY KEY, orden TEXT NOT NULL, de TEXT NOT NULL, texto TEXT NOT NULL, fecha TEXT NOT NULL, leido INTEGER);
CREATE TABLE IF NOT EXISTS respuestas (orden TEXT PRIMARY KEY, aprobado INTEGER NOT NULL, fecha TEXT NOT NULL, condiciones TEXT NOT NULL, motivo TEXT, estimada TEXT);
CREATE TABLE IF NOT EXISTS solicitudes (id INTEGER PRIMARY KEY, nro INTEGER NOT NULL, cliente TEXT NOT NULL, fecha TEXT NOT NULL, equipo TEXT NOT NULL, falla TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notas (nro INTEGER PRIMARY KEY, cliente TEXT NOT NULL, fecha TEXT NOT NULL, medio TEXT NOT NULL,
  lista TEXT NOT NULL, dolar REAL NOT NULL, total REAL NOT NULL);
CREATE TABLE IF NOT EXISTS notas_items (nro INTEGER NOT NULL REFERENCES notas(nro), articulo TEXT NOT NULL, cantidad INTEGER NOT NULL,
  precio REAL NOT NULL, tasa_iva REAL NOT NULL, bonif REAL NOT NULL);
CREATE INDEX IF NOT EXISTS notas_cliente ON notas(cliente);
-- Reservas: el cliente aparta artículos en la app y los paga al retirarlos en el local (src/dominio/reservas.ts).
-- clave: la que genera la app por pedido, para que un reintento no reserve dos veces.
CREATE TABLE IF NOT EXISTS reservas (nro INTEGER PRIMARY KEY, clave TEXT NOT NULL UNIQUE, cliente TEXT NOT NULL, creada TEXT NOT NULL,
  estado TEXT NOT NULL, actualizada TEXT NOT NULL, lista TEXT NOT NULL, dolar REAL NOT NULL, total REAL NOT NULL, nota TEXT);
CREATE TABLE IF NOT EXISTS reservas_items (nro INTEGER NOT NULL REFERENCES reservas(nro), articulo TEXT NOT NULL, cantidad INTEGER NOT NULL,
  precio REAL NOT NULL);
CREATE INDEX IF NOT EXISTS reservas_cliente ON reservas(cliente);
CREATE INDEX IF NOT EXISTS reservas_estado ON reservas(estado);
CREATE INDEX IF NOT EXISTS mensajes_orden ON mensajes(orden);
-- Todo lo que la app y el panel cambiaron (src/dominio/actividad.ts). cargado: cuándo entró, si fue con el local apagado.
CREATE TABLE IF NOT EXISTS actividad (id INTEGER PRIMARY KEY, hecho TEXT NOT NULL, cargado TEXT, quien TEXT NOT NULL,
  accion TEXT NOT NULL, resultado TEXT NOT NULL, detalle TEXT, datos TEXT);
CREATE INDEX IF NOT EXISTS actividad_hecho ON actividad(hecho);
-- La anterior (solo lo hecho sin conexión, y anotaba las entradas al panel): la reemplaza actividad.
DROP TABLE IF EXISTS sin_conexion;
CREATE TABLE IF NOT EXISTS verificadores (tabla TEXT NOT NULL, quien TEXT NOT NULL, hash TEXT NOT NULL, valor TEXT NOT NULL,
  PRIMARY KEY (tabla, quien));
`

import type { FiltroActividad, Hecho } from '../dominio/actividad.ts'
export type Prefs = { foto: string | null; notificaciones: boolean; avisosServicio: boolean }
export type Movimiento = { id: string; fecha: string; detalle: string; puntos: number }
export type Cupon = { codigo: string; premio: string; fecha: string; vence: string }
export type Mensaje = { id: string; de: 'cliente' | 'tecnico'; texto: string; fecha: string; leido?: boolean }
export type Respuesta = { aprobado: boolean; fecha: string; condiciones: string; motivo?: string; estimada: string | null }
export type Solicitud = { id: string; nro: number; fecha: string; equipo: string; falla: string }
export type Nota = { nro: number; cliente: string; fecha: string; medio: string; lista: string; dolar: number; total: number;
  items: { articulo: string; cantidad: number; precio: number; tasaIva: number; bonif: number }[] }
/** Abiertas: el local todavía las tiene apartadas. Cerradas: retirada (la pagó en el mostrador) o cancelada. */
export const ESTADOS_RESERVA = ['pendiente', 'lista', 'retirada', 'cancelada'] as const
export type EstadoReserva = (typeof ESTADOS_RESERVA)[number]
export const ABIERTAS: readonly EstadoReserva[] = ['pendiente', 'lista']
export type Reserva = { nro: number; clave: string; cliente: string; creada: string; estado: EstadoReserva; actualizada: string; lista: string
  dolar: number; total: number; items: { articulo: string; cantidad: number; precio: number }[]
  /** Lo que cambió al confirmarla, si se hizo sin el local (src/dominio/reservas.ts). */
  nota: string | null }

type Row = Record<string, unknown>
export type Acceso = { creado: string; actualizado: string }

// scrypt con sal propia por clave; se guarda "sal:hash" en hex.
function hashear(clave: string) {
  const sal = randomBytes(16)
  return `${sal.toString('hex')}:${scryptSync(clave, sal, 32).toString('hex')}`
}
/** "sal:hash" guardado → sal y hash, o null si está mal formado (un hash que no mide 32 bytes nunca coincide). */
function partes(guardado: unknown) {
  const [sal, hash] = String(guardado ?? '').split(':')
  const h = Buffer.from(hash ?? '', 'hex')
  return sal && h.length === 32 ? { sal: Buffer.from(sal, 'hex'), hash: h } : null
}
function coincide(guardado: unknown, clave: string) {
  const p = partes(guardado)
  return !!p && timingSafeEqual(p.hash, scryptSync(clave, p.sal, 32))
}
const scryptAsync = promisify(scrypt) as (clave: string, sal: Buffer, largo: number) => Promise<Buffer>
/** Igual que coincide, sin frenar la API (para probar muchas claves en segundo plano). */
async function coincideEnSegundoPlano(guardado: unknown, clave: string) {
  const p = partes(guardado)
  return !!p && timingSafeEqual(p.hash, await scryptAsync(clave, p.sal, 32))
}

export class AppStore {
  private readonly db: DatabaseSync
  /** Se abrió o cerró una sesión (la copia en la nube sube sus índices en el momento: subida.ts). */
  alCambiarSesiones: () => void = () => {}

  constructor(ruta: string) {
    mkdirSync(dirname(ruta), { recursive: true })
    this.db = new DatabaseSync(ruta)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;' + ESQUEMA)
    this.agregarColumna('reservas', 'nota', 'TEXT') // 1.17.2
  }

  /** Columna nueva en una tabla que ya existía (CREATE TABLE IF NOT EXISTS no la agrega). */
  private agregarColumna(tabla: string, columna: string, tipo: string) {
    const hay = (this.db.prepare(`PRAGMA table_info(${tabla})`).all() as Row[]).some((c) => c.name === columna)
    if (!hay) this.db.exec(`ALTER TABLE ${tabla} ADD COLUMN ${columna} ${tipo}`)
  }
  private uno(sql: string, ...p: (string | number | null)[]) {
    return this.db.prepare(sql).get(...p) as Row | undefined
  }
  private todos(sql: string, ...p: (string | number | null)[]) {
    return this.db.prepare(sql).all(...p) as Row[]
  }
  private correr(sql: string, ...p: (string | number | null)[]) {
    return this.db.prepare(sql).run(...p)
  }
  private transaccion<T>(f: () => T): T {
    this.db.exec('BEGIN')
    try {
      const r = f()
      this.db.exec('COMMIT')
      return r
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  // ---- Actividad: todo lo que se cambió desde la app y el panel (src/dominio/actividad.ts)

  registrarActividad(h: Omit<Hecho, 'id'>) {
    this.correr('INSERT INTO actividad (hecho, cargado, quien, accion, resultado, detalle, datos) VALUES (?, ?, ?, ?, ?, ?, ?)',
      h.hecho, h.cargado, h.quien, h.accion, h.resultado, h.detalle, h.datos)
  }
  /** Lo último primero, de a `limite`; `total` y `errores` son de todo lo que cumple el filtro. */
  actividad(f: FiltroActividad, limite = 200) {
    const donde: string[] = []
    const p: (string | number)[] = []
    // Las fechas del filtro son días del local; `hecho` está en UTC: se compara por el día en hora local.
    if (f.desde) donde.push("date(hecho, 'localtime') >= ?"), p.push(f.desde)
    if (f.hasta) donde.push("date(hecho, 'localtime') <= ?"), p.push(f.hasta)
    if (f.q) donde.push('(quien LIKE ? OR accion LIKE ? OR detalle LIKE ?)'), p.push(...Array(3).fill(`%${f.q}%`))
    if (f.resultado) donde.push('resultado = ?'), p.push(f.resultado)
    if (f.origen) donde.push(f.origen === 'nube' ? 'cargado IS NOT NULL' : 'cargado IS NULL')
    const w = donde.length ? `WHERE ${donde.join(' AND ')}` : ''
    const cuenta = this.uno(`SELECT COUNT(*) AS total, SUM(resultado = 'error') AS errores FROM actividad ${w}`, ...p)!
    const filas = this.todos(`SELECT * FROM actividad ${w} ORDER BY hecho DESC, id DESC LIMIT ? OFFSET ?`, ...p, limite, f.inicio) as Hecho[]
    return { total: Number(cuenta.total), errores: Number(cuenta.errores ?? 0), filas }
  }

  /** Cierra la base (la réplica en la nube la reemplaza por una versión nueva). */
  cerrar() {
    this.db.close()
  }

  /** Copia consistente de la base (aunque la API esté atendiendo) en `destino`, que no debe existir. */
  copiarA(destino: string) {
    this.correr('VACUUM INTO ?', destino)
  }

  // ---- Acceso de clientes: la cuenta es del cliente (CLI_CODIGO); entra con cualquiera de sus DNI/CUIT.

  /**
   * Hasta la v1.2 las claves se guardaban por el DNI tipeado (tabla claves). Se pasan a su cliente una sola vez;
   * las que no corresponden a ningún cliente se descartan.
   */
  migrarClaves(clienteDeDni: (dni: string) => string | undefined, fecha: string) {
    if (!this.uno("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'claves'")) return
    this.transaccion(() => {
      for (const r of this.todos('SELECT dni, hash FROM claves')) {
        const cliente = clienteDeDni(String(r.dni))
        if (cliente) this.correr('INSERT OR IGNORE INTO accesos (cliente, hash, creado, actualizado) VALUES (?, ?, ?, ?)', cliente, String(r.hash), fecha, fecha)
      }
      this.db.exec('DROP TABLE claves')
    })
  }
  fijarClave(cliente: string, clave: string, fecha: string) {
    const hash = hashear(clave)
    this.correr(`INSERT INTO accesos (cliente, hash, creado, actualizado) VALUES (?, ?, ?, ?)
      ON CONFLICT(cliente) DO UPDATE SET hash = excluded.hash, actualizado = excluded.actualizado`, cliente, hash, fecha, fecha)
    this.guardarVerificador('accesos', cliente, hash, clave)
  }
  /**
   * Alta en bloque, en una sola transacción. Con `pisar`, a los que ya tenían cuenta les cambia la clave
   * y les cierra las sesiones; sin `pisar`, los deja como están. Devuelve cuántas cuentas se fijaron.
   */
  fijarClaves(cuentas: { cliente: string; clave: string }[], fecha: string, pisar: boolean) {
    return this.transaccion(() => {
      let fijadas = 0
      for (const { cliente, clave } of cuentas) {
        if (!pisar && this.acceso(cliente)) continue
        this.fijarClave(cliente, clave, fecha)
        this.cerrarSesiones(cliente)
        fijadas++
      }
      return fijadas
    })
  }
  claveValida(cliente: string, clave: string) {
    return coincide(this.uno('SELECT hash FROM accesos WHERE cliente = ?', cliente)?.hash, clave)
  }
  // ---- Versión liviana de cada clave, para la copia en la nube (app/verificador.ts)
  // Va en su propia tabla, atada al hash de la clave que la generó: si la clave cambia o la cuenta se quita (también
  // desde una versión anterior de la API, que no conoce esta tabla), la versión liviana deja de valer sola.

  private guardarVerificador(tabla: 'accesos' | 'admins', quien: string, hash: string, clave: string) {
    this.correr(`INSERT INTO verificadores (tabla, quien, hash, valor) VALUES (?, ?, ?, ?)
      ON CONFLICT(tabla, quien) DO UPDATE SET hash = excluded.hash, valor = excluded.valor`, tabla, quien, hash, verificador(clave))
  }
  /** Las cuentas (o admins) cuya versión liviana falta o es de otra clave, con el hash vigente. */
  private sinVerificador(tabla: 'accesos' | 'admins', quien?: string) {
    const col = tabla === 'accesos' ? 'cliente' : 'usuario'
    return this.todos(`SELECT t.${col} AS quien, t.hash FROM ${tabla} t
      LEFT JOIN verificadores v ON v.tabla = '${tabla}' AND v.quien = t.${col} AND v.hash = t.hash
      WHERE v.valor IS NULL${quien === undefined ? '' : ` AND t.${col} = ?`}`, ...(quien === undefined ? [] : [quien])) as { quien: string; hash: string }[]
  }
  private vigentes(tabla: 'accesos' | 'admins') {
    const col = tabla === 'accesos' ? 'cliente' : 'usuario'
    return new Map(this.todos(`SELECT t.${col} AS quien, v.valor FROM ${tabla} t
      JOIN verificadores v ON v.tabla = '${tabla}' AND v.quien = t.${col} AND v.hash = t.hash`).map((r) => [r.quien as string, r.valor as string]))
  }
  /**
   * Las cuentas anteriores a la v1.10 no tienen la versión liviana: se completa cuando entran (ahí se conoce la
   * clave, ya comprobada) o en segundo plano si la clave es la que se pone sola (completarVerificadores).
   */
  recordarVerificador(cliente: string, clave: string) {
    for (const r of this.sinVerificador('accesos', cliente)) this.guardarVerificador('accesos', r.quien, r.hash, clave)
  }
  /** Prueba `candidata(cliente)` en las cuentas sin versión liviana y la completa donde coincide. */
  async completarVerificadores(candidata: (cliente: string) => string | null, yaProbados: Set<string>) {
    let completados = 0
    for (const { quien: cliente, hash } of this.sinVerificador('accesos')) {
      const clave = !yaProbados.has(cliente + hash) && candidata(cliente)
      yaProbados.add(cliente + hash)
      if (clave && (await coincideEnSegundoPlano(hash, clave))) {
        this.guardarVerificador('accesos', cliente, hash, clave)
        completados++
      }
    }
    return completados
  }
  /** Cliente → versión liviana de su clave vigente (para la copia en la nube). */
  verificadores() {
    return this.vigentes('accesos')
  }
  acceso(cliente: string): Acceso | null {
    return (this.uno('SELECT creado, actualizado FROM accesos WHERE cliente = ?', cliente) as Acceso | undefined) ?? null
  }
  /** Clientes con cuenta en la app (para marcarlos en la búsqueda del admin). */
  accesos(): Map<string, Acceso> {
    return new Map(this.todos('SELECT cliente, creado, actualizado FROM accesos').map(({ cliente, ...a }) => [cliente as string, a as Acceso]))
  }
  /** Quita la cuenta y cierra sus sesiones abiertas. */
  quitarAcceso(cliente: string) {
    this.transaccion(() => {
      this.correr('DELETE FROM accesos WHERE cliente = ?', cliente)
      this.cerrarSesiones(cliente)
    })
  }
  cerrarSesiones(cliente: string) {
    this.correr('DELETE FROM sesiones WHERE cliente = ?', cliente)
    this.alCambiarSesiones()
  }
  abrirSesion(token: string, cliente: string, fecha: string) {
    this.correr('INSERT INTO sesiones (token, cliente, creada) VALUES (?, ?, ?)', token, cliente, fecha)
    this.alCambiarSesiones()
  }
  /** Todas las sesiones abiertas de clientes (para la copia en la nube). */
  sesiones() {
    return this.todos('SELECT token, cliente FROM sesiones') as { token: string; cliente: string }[]
  }
  clienteDeSesion(token: string) {
    return this.uno('SELECT cliente FROM sesiones WHERE token = ?', token)?.cliente as string | undefined
  }

  // ---- Administradores del local (se crean desde la consola del servidor)

  fijarAdmin(usuario: string, clave: string, fecha: string) {
    const hash = hashear(clave)
    this.correr(`INSERT INTO admins (usuario, hash, creado) VALUES (?, ?, ?)
      ON CONFLICT(usuario) DO UPDATE SET hash = excluded.hash`, usuario, hash, fecha)
    this.guardarVerificador('admins', usuario, hash, clave)
  }
  /** Borra el usuario del panel con sus sesiones y su versión liviana de la clave. Devuelve si existía. */
  quitarAdmin(usuario: string) {
    let existia = false
    this.transaccion(() => {
      existia = !!this.uno('SELECT usuario FROM admins WHERE usuario = ?', usuario)
      this.correr('DELETE FROM sesiones_admin WHERE usuario = ?', usuario)
      this.correr("DELETE FROM verificadores WHERE tabla = 'admins' AND quien = ?", usuario)
      this.correr('DELETE FROM admins WHERE usuario = ?', usuario)
    })
    this.alCambiarSesiones()
    return existia
  }
  recordarVerificadorAdmin(usuario: string, clave: string) {
    for (const r of this.sinVerificador('admins', usuario)) this.guardarVerificador('admins', r.quien, r.hash, clave)
  }
  verificadoresAdmin() {
    return this.vigentes('admins')
  }
  sesionesAdmin() {
    return this.todos('SELECT token, usuario FROM sesiones_admin') as { token: string; usuario: string }[]
  }
  adminValido(usuario: string, clave: string) {
    return coincide(this.uno('SELECT hash FROM admins WHERE usuario = ?', usuario)?.hash, clave)
  }
  abrirSesionAdmin(token: string, usuario: string, fecha: string) {
    this.correr('INSERT INTO sesiones_admin VALUES (?, ?, ?)', token, usuario, fecha)
    this.alCambiarSesiones()
  }
  adminDeSesion(token: string) {
    return this.uno('SELECT usuario FROM sesiones_admin WHERE token = ?', token)?.usuario as string | undefined
  }

  // ---- Perfil

  prefs(cliente: string): Prefs | null {
    const r = this.uno('SELECT * FROM prefs WHERE cliente = ?', cliente)
    return r ? { foto: r.foto as string | null, notificaciones: !!r.notificaciones, avisosServicio: !!r.avisos_servicio } : null
  }
  guardarPrefs(cliente: string, p: Prefs) {
    this.correr(`INSERT INTO prefs VALUES (?, ?, ?, ?) ON CONFLICT(cliente) DO UPDATE SET
      foto = excluded.foto, notificaciones = excluded.notificaciones, avisos_servicio = excluded.avisos_servicio`,
    cliente, p.foto, Number(p.notificaciones), Number(p.avisosServicio))
  }

  // ---- Puntos

  /** Movimientos que no salen de un comprobante (canjes, bonificaciones). */
  puntos(cliente: string): Movimiento[] {
    return this.todos('SELECT id, fecha, detalle, puntos FROM puntos WHERE cliente = ?', cliente) as Movimiento[]
  }
  /** Puntos sumados desde una fecha, por cliente (para el ranking). */
  puntosGanadosDesde(desde: string) {
    const rs = this.todos('SELECT cliente, SUM(puntos) AS p FROM puntos WHERE puntos > 0 AND fecha >= ? GROUP BY cliente', desde)
    return new Map(rs.map((r) => [r.cliente as string, Number(r.p)]))
  }
  cupones(cliente: string, vigentesDesde: string): Cupon[] {
    return this.todos('SELECT codigo, premio, fecha, vence FROM cupones WHERE cliente = ? AND vence >= ? ORDER BY fecha DESC, rowid DESC',
      cliente, vigentesDesde) as Cupon[]
  }
  canjear(cliente: string, mov: Movimiento, cupon: Cupon) {
    this.transaccion(() => {
      this.correr('INSERT INTO puntos VALUES (?, ?, ?, ?, ?)', mov.id, cliente, mov.fecha, mov.detalle, mov.puntos)
      this.correr('INSERT INTO cupones VALUES (?, ?, ?, ?, ?)', cupon.codigo, cliente, cupon.premio, cupon.fecha, cupon.vence)
    })
  }

  // ---- Servicio técnico

  mensajes(orden: string): Mensaje[] {
    return this.todos('SELECT * FROM mensajes WHERE orden = ? ORDER BY id', orden).map((r) => ({
      id: 'm' + r.id, de: r.de as Mensaje['de'], texto: r.texto as string, fecha: r.fecha as string,
      ...(r.de === 'tecnico' ? { leido: !!r.leido } : {}),
    }))
  }
  agregarMensaje(orden: string, de: Mensaje['de'], texto: string, fecha: string) {
    this.correr('INSERT INTO mensajes (orden, de, texto, fecha, leido) VALUES (?, ?, ?, ?, ?)', orden, de, texto, fecha, de === 'tecnico' ? 0 : null)
  }
  marcarLeidos(orden: string) {
    this.correr("UPDATE mensajes SET leido = 1 WHERE orden = ? AND de = 'tecnico'", orden)
  }
  respuesta(orden: string): Respuesta | null {
    const r = this.uno('SELECT * FROM respuestas WHERE orden = ?', orden)
    if (!r) return null
    return { aprobado: !!r.aprobado, fecha: r.fecha as string, condiciones: r.condiciones as string,
      ...(r.motivo != null ? { motivo: r.motivo as string } : {}), estimada: (r.estimada as string | null) ?? null }
  }
  guardarRespuesta(orden: string, r: Respuesta) {
    this.correr('INSERT INTO respuestas VALUES (?, ?, ?, ?, ?, ?)', orden, Number(r.aprobado), r.fecha, r.condiciones, r.motivo ?? null, r.estimada)
  }
  solicitudes(cliente: string): Solicitud[] {
    return this.todos('SELECT id, nro, fecha, equipo, falla FROM solicitudes WHERE cliente = ? ORDER BY id DESC', cliente)
      .map((r) => ({ ...(r as Solicitud), id: 's' + r.id }))
  }
  agregarSolicitud(cliente: string, fecha: string, equipo: string, falla: string): Solicitud {
    return this.transaccion(() => {
      const nro = 1 + Number(this.uno('SELECT COUNT(*) AS n FROM solicitudes WHERE cliente = ?', cliente)!.n)
      const { lastInsertRowid } = this.correr('INSERT INTO solicitudes (nro, cliente, fecha, equipo, falla) VALUES (?, ?, ?, ?, ?)',
        nro, cliente, fecha, equipo, falla)
      return { id: 's' + lastInsertRowid, nro, fecha, equipo, falla }
    })
  }

  // ---- Notas de venta (compras pagadas en la app; el local las pasa al sistema)

  notas(cliente: string): Nota[] {
    return this.todos('SELECT * FROM notas WHERE cliente = ?', cliente).map((n) => this.conItems(n))
  }
  notasDesde(desde: string): Nota[] {
    return this.todos('SELECT * FROM notas WHERE fecha >= ?', desde).map((n) => this.conItems(n))
  }
  agregarNota(nota: Omit<Nota, 'nro'>): Nota {
    return this.transaccion(() => {
      const { lastInsertRowid } = this.correr('INSERT INTO notas (cliente, fecha, medio, lista, dolar, total) VALUES (?, ?, ?, ?, ?, ?)',
        nota.cliente, nota.fecha, nota.medio, nota.lista, nota.dolar, nota.total)
      const nro = Number(lastInsertRowid)
      for (const i of nota.items)
        this.correr('INSERT INTO notas_items VALUES (?, ?, ?, ?, ?, ?)', nro, i.articulo, i.cantidad, i.precio, i.tasaIva, i.bonif)
      return { ...nota, nro }
    })
  }
  private conItems(n: Row): Nota {
    const items = this.todos('SELECT * FROM notas_items WHERE nro = ? ORDER BY rowid', n.nro as number)
      .map((i) => ({ articulo: i.articulo as string, cantidad: Number(i.cantidad), precio: Number(i.precio), tasaIva: Number(i.tasa_iva), bonif: Number(i.bonif) }))
    return { ...(n as Omit<Nota, 'items'>), items }
  }

  // ---- Reservas (se pagan al retirar en el local)

  reservas(cliente: string): Reserva[] {
    return this.todos('SELECT * FROM reservas WHERE cliente = ? ORDER BY nro DESC', cliente).map((r) => this.reservaConItems(r))
  }
  /** Las abiertas (todas) o, con `desde`, todas las creadas desde esa fecha. Las más nuevas primero. */
  reservasDelLocal(filtro: { abiertas: true } | { desde: string }): Reserva[] {
    const rs = 'abiertas' in filtro
      ? this.todos(`SELECT * FROM reservas WHERE estado IN (${ABIERTAS.map(() => '?').join(', ')}) ORDER BY nro DESC`, ...ABIERTAS)
      : this.todos('SELECT * FROM reservas WHERE creada >= ? ORDER BY nro DESC', filtro.desde)
    return rs.map((r) => this.reservaConItems(r))
  }
  reserva(nro: number): Reserva | null {
    const r = this.uno('SELECT * FROM reservas WHERE nro = ?', nro)
    return r ? this.reservaConItems(r) : null
  }
  reservaPorClave(clave: string): Reserva | null {
    const r = this.uno('SELECT * FROM reservas WHERE clave = ?', clave)
    return r ? this.reservaConItems(r) : null
  }
  /** Unidades apartadas en reservas abiertas, por artículo. */
  apartado(): Map<string, number> {
    const rs = this.todos(`SELECT i.articulo, SUM(i.cantidad) AS n FROM reservas_items i JOIN reservas r ON r.nro = i.nro
      WHERE r.estado IN (${ABIERTAS.map(() => '?').join(', ')}) GROUP BY i.articulo`, ...ABIERTAS)
    return new Map(rs.map((r) => [r.articulo as string, Number(r.n)]))
  }
  agregarReserva(r: Omit<Reserva, 'nro'>): Reserva {
    return this.transaccion(() => {
      const { lastInsertRowid } = this.correr(
        'INSERT INTO reservas (clave, cliente, creada, estado, actualizada, lista, dolar, total, nota) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        r.clave, r.cliente, r.creada, r.estado, r.actualizada, r.lista, r.dolar, r.total, r.nota)
      const nro = Number(lastInsertRowid)
      for (const i of r.items) this.correr('INSERT INTO reservas_items VALUES (?, ?, ?, ?)', nro, i.articulo, i.cantidad, i.precio)
      return { ...r, nro }
    })
  }
  cambiarEstadoReserva(nro: number, estado: EstadoReserva, fecha: string) {
    this.correr('UPDATE reservas SET estado = ?, actualizada = ? WHERE nro = ?', estado, fecha, nro)
  }
  private reservaConItems(r: Row): Reserva {
    const items = this.todos('SELECT * FROM reservas_items WHERE nro = ? ORDER BY rowid', r.nro as number)
      .map((i) => ({ articulo: i.articulo as string, cantidad: Number(i.cantidad), precio: Number(i.precio) }))
    return { ...(r as Omit<Reserva, 'items'>), nro: Number(r.nro), dolar: Number(r.dolar), total: Number(r.total), nota: (r.nota as string | null) ?? null, items }
  }
}
