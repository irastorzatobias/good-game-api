// Alta de proveedores: los últimos dados de alta contra el plan armado con su ficha (código, clase y localidad).
import { planAltaProveedor } from '../../src/acciones/proveedor.ts'
import { resolver } from '../../src/escritor/plan.ts'
import type { Caso, Datos } from './comun.ts'

export function* casosAltaProveedor(datos: Datos, ultimos = 100): Generator<Caso | Error> {
  const provincias = new Map([...datos.filas('provinc', () => true)].map((p) => [p.PC_LETR as string, p.PC_NOMB as string]))
  const pueblos = new Map([...datos.filas('pueblos', () => true)].map((p) => [p.PB_CODI as number, p]))
  const t = datos.tabla('proveedo')
  for (let i = Math.max(0, t.cantidad - ultimos); i < t.cantidad; i++) {
    if (t.borrado(i)) continue
    const p = t.fila(i)
    const nombre = `proveedor ${p.PR_CODIGO} ${p.PR_NOMBRE}`
    const pb = pueblos.get(p.PR_CODLOC as number)
    try {
      const plan = planAltaProveedor({
        nombre: p.PR_NOMBRE as string, fantasia: p.PR_FANTAS as string, direccion: p.PR_DIRECC as string, barrio: p.PR_BARRIO as string,
        telefono: p.PR_TELEFO as string, email: p.PR_E_MAIL as string, tipoIva: (p.PR_CODIVA as number) || undefined, cuit: p.PR_CUIT__ as string,
        condicionIb: (p.PR_COND_IB as 'I' | 'N' | 'E') || undefined, ingresosBrutos: p.PR_INGB as string,
        localidad: pb && {
          codigo: pb.PB_CODI as number, nombre: pb.PB_LOCA as string, provincia: provincias.get(pb.PB_PROV as string) ?? '',
          postal: pb.PB_POST as string, caracteristica: pb.PB_CARA as string,
        },
      }, p.PR_SUCURS as string)
      yield { nombre, planeado: resolver(plan, { codigo: p.PR_CODIGO as number }), real: [p] }
    } catch (e) {
      yield new Error(`${nombre}: ${(e as Error).message}`)
    }
  }
}
