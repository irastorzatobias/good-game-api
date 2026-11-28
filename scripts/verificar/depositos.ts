// Depósitos bancarios: cada depósito del año contra el plan armado con sus valores. Compara dep_cuer, caja y deposito, y
// cómo quedaron los cupones y cheques depositados (solo los campos que cambia el depósito).
import { planDeposito, type ValoresDeposito } from '../../src/acciones/deposito.ts'
import { CLAVE_DOC, leerFormato, resolver, resolverCambios, type Alta } from '../../src/escritor/plan.ts'
import type { Fila } from '../../src/dbf/tabla.ts'
import { type Caso, type Datos } from './comun.ts'

const TIPO = { T: 'tarjetas', C: 'cheques', E: 'efectivo', D: 'mayor' } as const

export function* casosDeposito(datos: Datos, desde: string): Generator<Caso | Error> {
  const fecha = desde.replaceAll('-', '')
  const deps = [...datos.filas('deposito', (c) => c('DP_FECDEP') >= fecha && c('DP_ANULADA') !== 'T')]
  const cuer = datos.agrupar('dep_cuer', 'DC_DOCKEY')
  // La clave de los depósitos tiene su propio contador: en caja se repite con movimientos viejos de otros conceptos.
  const cajas = new Map([...datos.filas('caja', (c) => c('CAJ_CONCEP').trim() === '11' && c('CAJ_FECHA_') >= fecha)].map((c) => [c.CAJ_CLAVE_ as string, c]))
  const bancos = new Map([...datos.filas('bancos', () => true)].map((b) => [String(b.BA_CODIGO), b.BA_NOMBRE as string]))
  const tarjetas = new Map([...datos.filas('tarjetas', () => true)].map((t) => [Number(t.TAR_CODI), t.TAR_TIPO as string]))
  // Cupones y cheques ya depositados, por fecha de salida + número + importe (así se encuentra cuál salió en cada boleta).
  const porSalida = (tabla: string, f: string, n: string, i: string) => {
    const m = new Map<string, Fila[]>()
    for (const x of datos.filas(tabla, (c) => c(f) >= fecha)) {
      const k = `${x[f]}|${x[n]}|${x[i]}`
      m.set(k, [...(m.get(k) ?? []), x])
    }
    return m
  }
  const cupones = porSalida('mov_tarj', 'CP_FECSAL', 'CP_NUMERO', 'CP_IMPORT')
  const cheques = porSalida('cheques', 'CH_FECSA', 'CH_NUMER', 'CH_IMPOR')
  for (const d of deps) {
    const clave = d.DP_KEYDOC as string
    const nombre = `depósito ${d.DP_FECDEP} banco ${d.DP_BANCOS} boleta ${d.DP_NROBOL}`
    try {
      const renglones = cuer.get(clave) ?? []
      const tipos = new Set(renglones.map((r) => r.DC_T_PAGO as keyof typeof TIPO))
      if (tipos.size !== 1) throw new Error(`renglones de tipos ${[...tipos].join(',') || '(ninguno)'}`)
      const tipo = TIPO[[...tipos][0]]
      const banco = { codigo: String(d.DP_BANCOS), nombre: bancos.get(String(d.DP_BANCOS)) ?? '' }
      const usados = new Set<Fila>()
      const tomar = (m: Map<string, Fila[]>, r: Fila) => {
        const x = (m.get(`${d.DP_FECDEP}|${r.DC_NUMERO}|${r.DC_IMPORT}`) ?? []).find((y) => !usados.has(y))
        if (!x) throw new Error(`no está el valor ${r.DC_NUMERO} depositado`)
        usados.add(x)
        return x
      }
      const reales: Fila[] = []
      let valores: ValoresDeposito
      if (tipo === 'tarjetas') {
        valores = {
          tipo, cupones: renglones.map((r) => {
            const c = tomar(cupones, r)
            reales.push(c)
            return { clave: c.CP_CLAVE_ as string, tarjeta: tarjetas.get(Number(c.CP_BANCO_)) ?? '', concepto: c.CP_CONCEP as string, numero: c.CP_NUMERO as string, importe: c.CP_IMPORT as number }
          }),
        }
      } else if (tipo === 'cheques') {
        valores = {
          tipo, cheques: renglones.map((r) => {
            const c = tomar(cheques, r)
            reales.push(c)
            return { clave: c.CH_CLAVE_ as string, banco: c.CH_BANCO as string, plaza: c.CH_PLAZA as string, numero: c.CH_NUMER as string, fecha: c.CH_FECCH as string, importe: c.CH_IMPOR as number }
          }),
        }
      } else {
        valores = { tipo, importe: renglones[0].DC_IMPORT as number }
      }
      const plan = planDeposito({ fecha: d.DP_FECDEP as string, acreditacion: d.DP_F_ACRE as string, banco, acreditado: d.DP_ACREDI as number, valores })
      const caja = cajas.get(clave)
      const contadores = { clave: leerFormato(clave, CLAVE_DOC)!, boleta: Number(d.DP_NROBOL), caja: (caja?.CAJ_CODIGO as number) ?? 0 }
      // De los valores depositados se comparan solo los campos que cambia el depósito.
      const cambios: Alta[] = resolverCambios(plan, contadores).map((c) => ({ tabla: c.tabla, fila: c.campos as Alta['fila'] }))
      const parcial = reales.map((x, i) => Object.fromEntries(Object.keys(cambios[i]?.fila ?? {}).map((k) => [k, x[k]])))
      const altas = resolver(plan, contadores)
      yield { nombre, planeado: [...cambios, ...altas], real: [...parcial, ...renglones, ...(caja ? [caja] : []), d] }
    } catch (e) {
      yield new Error(`${nombre}: ${(e as Error).message}`)
    }
  }
}
