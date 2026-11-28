// good-game-api               levanta la API (en Windows, la primera vez pide elegir la carpeta del sistema)
// good-game-api clave DNI X   da de alta o cambia la clave de un cliente
// good-game-api cuentas      cuenta para todos los clientes con CUIT o DNI: entran con ese número y esa es la clave
//                             (--todas: también a los que ya tenían otra clave)
// good-game-api admin U X     crea un usuario del panel del local (/admin) o le cambia la clave
// good-game-api revisar       comprueba la configuración y lee las tablas
// good-game-api backup        hace ahora la copia de seguridad de la base de la app
// good-game-api version       muestra la versión (la usa Actualizar.bat)
// good-game-api estado        tablero de estado del servidor (también al abrir el .exe si ya corre como servicio)
// good-game-api huella A B    qué cambió entre dos copias de la carpeta del sistema (antes/después de una operación)
// good-game-api probar-escritura COPIA   escribe una nota de venta de prueba en una copia del sistema (driver FoxPro)
import { networkInterfaces } from 'node:os'
import { ArchivoContenido } from './app/contenido.ts'
import { AppStore } from './app/store.ts'
import { guardarSistema, leerConfig } from './config.ts'
import type { Deps } from './dominio/deps.ts'
import { servidor } from './http.ts'
import { rutas } from './rutas.ts'
import { Consultas } from './sistema/consultas.ts'
import { Sistema, TABLAS } from './sistema/sistema.ts'
import { ArchivoPdfs } from './sistema/pdfs.ts'
import { existsSync } from 'node:fs'
import { elegirCarpeta, esWindows, esperarEnter } from './windows.ts'
import { VERSION } from './version.ts'
import { SERVICIO_API, servicio, tablero } from './estado.ts'
import { ahora } from './fechas.ts'
import { CLAVE_MINIMA, cuentasConDocumento } from './dominio/admin.ts'
import { respaldar, respaldarCadaDia } from './app/backups.ts'
import { HERRAMIENTAS, herramienta } from './herramientas.ts'
import { EscritorVfp } from './escritor/escritor.ts'
import { EscritorWine } from './escritor/wine.ts'
import { terminalDe } from './sistema/terminal.ts'
import { Nube } from './nube/subida.ts'

// node:sqlite avisa que es experimental en cada arranque: no aporta nada en el log.
process.removeAllListeners('warning').on('warning', (w) => w.name !== 'ExperimentalWarning' && console.warn(w))

/** Abre Sistema_Local. Si no está configurada o no es la carpeta correcta, en Windows se pide elegirla y se recuerda. */
function abrirSistema(carpeta: string | null): Sistema {
  let motivo = 'Todavía no se eligió la carpeta del sistema.'
  if (carpeta) {
    try {
      return new Sistema(carpeta)
    } catch (e) {
      motivo = (e as Error).message
    }
  }
  if (!esWindows) throw new Error(`${motivo} Poné "sistema" en config.json o usá GG_SISTEMA.`)
  for (;;) {
    console.log(motivo)
    const elegida = elegirCarpeta('Elegí la carpeta del sistema de Good Game (la que tiene clientes.dbf, articulo.dbf, docum.dbf...)')
    if (!elegida) throw new Error('No se eligió ninguna carpeta.')
    try {
      const sistema = new Sistema(elegida)
      guardarSistema(elegida)
      return sistema
    } catch (e) {
      motivo = (e as Error).message
    }
  }
}

function abrir(): Deps & { puerto: number; tablas: Sistema; backups: string; nube: Nube | null } {
  const cfg = leerConfig()
  const tablas = abrirSistema(cfg.sistema)
  // Sin la carpeta de PDFs la app arma los suyos: no impide arrancar.
  const pdfs = cfg.pdfs && existsSync(cfg.pdfs) ? new ArchivoPdfs(cfg.pdfs) : null
  if (!pdfs) console.log(`Sin PDFs del sistema (no está ${cfg.pdfs ?? 'la carpeta "pdfs"'}): la app genera los suyos.`)
  const sistema = new Consultas(tablas, cfg.sucursal)
  const app = new AppStore(cfg.base)
  app.migrarClaves((dni) => sistema.clientesPorDni(dni)[0]?.CLI_CODIGO as string | undefined, ahora())
  // Lo que se valida antes de escribir se lee de la misma carpeta en la que se escribe.
  const escritura = cfg.escritura
    ? {
      escritor: cfg.wine ? new EscritorWine(cfg.escritura, cfg.wine.prefijo) : new EscritorVfp(cfg.escritura),
      terminal: terminalDe(cfg.escritura),
      sistema: new Sistema(cfg.escritura),
    }
    : null
  if (escritura) console.log(`Escribe en el sistema de ${cfg.escritura} (terminal ${escritura.terminal.machin}${cfg.wine ? ', con wine' : ''}).`)
  return { tablas, sistema, pdfs, app, contenido: new ArchivoContenido(cfg.contenido), escritura, puerto: cfg.puerto, backups: cfg.backups,
    nube: cfg.nube && new Nube(cfg.nube) }
}

const direcciones = () =>
  Object.values(networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i!.address)

const [comando, ...args] = process.argv.slice(2)
if (comando === 'version') {
  console.log(VERSION)
  process.exit(0)
}
/** Muestra el error y, con doble clic, espera un Enter para que se pueda leer antes de que se cierre la ventana. */
function fallar(e: unknown): never {
  console.error((e as Error).message)
  esperarEnter()
  process.exit(1)
}

function ejecutar() {
  const d = abrir()
  if (comando === 'clave') {
    const [dni, clave] = args
    if (!dni || !clave) throw new Error('Uso: good-game-api clave <DNI> <clave>')
    const cli = d.sistema.clientesPorDni(dni)[0]
    if (!cli) throw new Error(`No hay ningún cliente con DNI ${dni} en clientes.DBF`)
    d.app.fijarClave(cli.CLI_CODIGO as string, clave, ahora())
    console.log(`Clave guardada para ${cli.CLI_NOMBRE} (${cli.CLI_CODIGO})`)
  } else if (comando === 'cuentas') {
    const pisar = args.includes('--todas')
    console.log('Armando las cuentas (puede tardar un par de minutos)...')
    const r = cuentasConDocumento(d, pisar)
    console.log(`Cuentas nuevas: ${r.fijadas}. Entran con su CUIT (o DNI) y la clave es el mismo número.`)
    if (r.yaTenian) console.log(`${r.yaTenian} ya tenían cuenta y se dejaron con su clave (para ponerles el CUIT también: cuentas --todas).`)
    if (r.sinDocumento) console.log(`${r.sinDocumento} clientes no tienen CUIT ni DNI cargado en el sistema: quedan sin cuenta.`)
  } else if (comando === 'admin') {
    const [usuario, clave] = args
    if (!usuario || !clave) throw new Error('Uso: good-game-api admin <usuario> <clave>')
    if (clave.length < CLAVE_MINIMA) throw new Error(`La clave tiene que tener al menos ${CLAVE_MINIMA} caracteres`)
    d.app.fijarAdmin(usuario.toLowerCase(), clave, ahora())
    console.log(`Usuario del panel "${usuario.toLowerCase()}" listo. Entrá a la app en /admin.`)
  } else if (comando === 'backup') {
    console.log(`Copia guardada en ${respaldar(d.app, d.backups, true)}`)
  } else if (comando === 'revisar') {
    for (const t of TABLAS) console.log(`${t.padEnd(12)} ${d.tablas.tabla(t).cantidad} registros`)
    console.log(`Dólar: ${d.sistema.cotizacion().DC_COTIZA} · artículos a la venta: ${d.sistema.articulosVenta().length}`)
  } else if (!comando) {
    const api = rutas(d)
    servidor(api, { cliente: (t) => d.app.clienteDeSesion(t), admin: (t) => d.app.adminDeSesion(t) })
      .on('error', (e: NodeJS.ErrnoException) => {
        console.error(e.code === 'EADDRINUSE' ? `El puerto ${d.puerto} ya está en uso: ¿la API ya está corriendo (o como servicio)?` : e.message)
        esperarEnter()
        process.exit(1)
      })
      .listen(d.puerto, () => {
        console.log(`Good Game API ${VERSION} funcionando. Lee el sistema de ${d.tablas.carpeta}`)
        for (const ip of ['localhost', ...direcciones()]) console.log(`  http://${ip}:${d.puerto}`)
        respaldarCadaDia(d.app, d.backups)
        d.nube?.sincronizarSeguido(d, api)
        console.log('No cierres esta ventana mientras la app esté en uso.')
      })
  } else {
    throw new Error(`Comando desconocido: ${comando}`)
  }
}

// Con doble clic (hay consola) y la API instalada como servicio, abrir el .exe muestra cómo está en vez de
// intentar levantar otra. El servicio corre sin consola, así que nunca entra acá.
if (HERRAMIENTAS.includes(comando)) {
  herramienta(comando, args).then(() => process.exit(0), fallar)
} else if (comando === 'estado' || (!comando && esWindows && process.stdout.isTTY && servicio(SERVICIO_API).instalado)) {
  tablero(leerConfig()).catch(fallar)
} else {
  try {
    ejecutar()
  } catch (e) {
    fallar(e)
  }
}
