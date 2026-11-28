// Alta de clientes: los últimos clientes dados de alta contra el plan armado con su ficha. Comprueba el código, la
// condición de venta y que la localidad salga de pueblos/provinc como la escribe el sistema.
import { planAltaCliente, type Localidad } from '../../src/acciones/cliente.ts'
import { resolver } from '../../src/escritor/plan.ts'
import type { Caso, Datos } from './comun.ts'

export function* casosAltaCliente(datos: Datos, ultimos = 300): Generator<Caso | Error> {
  const provincias = new Map([...datos.filas('provinc', () => true)].map((p) => [p.PC_LETR as string, p.PC_NOMB as string]))
  const pueblos = new Map([...datos.filas('pueblos', () => true)].map((p) => [p.PB_CODI as number, p]))
  const t = datos.tabla('clientes')
  for (let i = Math.max(0, t.cantidad - ultimos); i < t.cantidad; i++) {
    if (t.borrado(i)) continue
    const c = t.fila(i)
    const p = pueblos.get(c.CLI_CODLOC as number)
    const nombre = `cliente ${c.CLI_CODIGO}`
    if (!p) {
      yield new Error(`${nombre}: localidad ${c.CLI_CODLOC} no está en pueblos`)
      continue
    }
    const localidad: Localidad = {
      codigo: p.PB_CODI as number, nombre: p.PB_LOCA as string, provincia: provincias.get(p.PB_PROV as string) ?? '',
      postal: p.PB_POST as string, caracteristica: p.PB_CARA as string,
    }
    try {
      const plan = planAltaCliente({
        nombre: c.CLI_NOMBRE as string, fantasia: c.CLI_FANTAS as string, direccion: c.CLI_DIRECC as string, barrio: c.CLI_BARRIO as string,
        documento: c.CLI_CUIT__ as string, tipoIva: c.CLI_TIPIVA as number, telefono: c.CLI_TELEFO as string,
        celular: c.CLI_CELULA as string, email: c.CLI_EMAIL_ as string, localidad,
      }, (c.CLI_CODIGO as string).slice(0, 1))
      yield { nombre, planeado: resolver(plan, { codigo: Number((c.CLI_CODIGO as string).slice(1)) }), real: [c] }
    } catch (e) {
      yield new Error(`${nombre}: ${(e as Error).message}`)
    }
  }
}
