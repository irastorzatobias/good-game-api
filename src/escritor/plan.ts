// Plan de escritura: lo que una acción escribe en el sistema, expresado como datos. Las acciones (src/acciones/) arman
// el plan con funciones puras, que se verifican contra lo que escribió sistema.exe; el escritor lo ejecuta en el sistema
// tomando los contadores bloqueados, como hace sistema.exe.
//
// Los contadores del sistema (codemstr.DOC_CLAV, numeros.N_*) guardan el PRÓXIMO valor a usar: el escritor lo lee,
// lo usa y lo avanza en uno mientras lo tiene bloqueado.

/**
 * Cómo se escribe un contador dentro de un campo: base, largo, relleno a la izquierda, prefijo y, si hace falta, un texto
 * después (el destino de un cheque depositado: "Bol" + Str(boleta, 10) + ", Bco 1").
 */
export type Formato = { base: 10 | 16; largo: number; relleno: ' ' | '0'; prefijo: string; sufijo?: string }

/** Valor de un campo. Las fechas van marcadas porque FoxPro las escribe distinto que el texto. */
export type Valor =
  | string | number | boolean | { fecha: string | null }
  /** Un contador del plan (más `mas`, para numerar varios registros seguidos con un solo número tomado). */
  | { contador: string; formato?: Formato; mas?: number }
  /**
   * El número de registro que le toca al alta, escrito con `formato` (sistema.exe arma así la clave de cheques y cupones:
   * la letra de la terminal + Str(RecNo(), 7)). Queda como contador con ese nombre.
   */
  | { registro: string; formato: Formato }

/** En un cambio, suma al valor que tiene el registro en ese momento (stock, saldos): nunca se pisa con un valor leído antes. */
export type Suma = { suma: number }

/**
 * Cómo se ubica un registro existente: igualdad exacta de campos (el texto se compara con el largo del campo). Un lógico
 * sirve de condición: anular solo lo que no está anulado, en el mismo paso en que se escribe.
 */
export type Donde = Record<string, string | number | boolean>

export type Paso =
  /**
   * Reserva el próximo valor de un contador y lo deja con ese nombre para los campos. El contador está en una tabla de
   * un solo registro o, con `donde`, en el registro que coincide (el número de boleta de cada banco).
   */
  | { tipo: 'contador'; nombre: string; tabla: string; campo: string; donde?: Donde }
  /**
   * Número siguiente al más alto de una tabla (el último por el índice `tag`), como hace sistema.exe con los números que
   * no tienen contador (ajustes de stock, órdenes): Go Bottom y uno más. `campo` puede ser numérico o texto con el número.
   */
  | {
    tipo: 'siguiente'; nombre: string; tabla: string; campo: string; tag?: string
    /**
     * Solo entre las claves del índice que empiezan así (el código de cliente: sucursal + número; el de artículo:
     * AR_SUCU + AR_CODI); el número es lo que sigue al prefijo en la clave.
     */
    prefijo?: string
    /**
     * Numeración que vuelve a empezar por período (los movimientos de caja por día, los cheques por mes): el más alto
     * de `campo` entre los registros con `fecha` entre `desde` y `hasta`, más uno.
     */
    periodo?: { fecha: string; desde: string; hasta: string }
  }
  /** Agrega un registro. Los campos que no figuran quedan vacíos, como los deja sistema.exe. */
  | { tipo: 'alta'; tabla: string; fila: Record<string, Valor> }
  /**
   * Cambia campos de UN registro vigente, ubicado por `donde`. Si no hay ninguno o hay más de uno, el plan falla y se
   * deshace: nunca se cambia un registro que no sea el esperado.
   */
  | { tipo: 'cambio'; tabla: string; donde: Donde; campos: Record<string, Valor | Suma> }

export type Plan = { accion: string; pasos: Paso[] }

/** Contadores con la clave interna de los comprobantes: "P" y el número en hexadecimal, 8 caracteres (P  2F4D6). */
export const CLAVE_DOC: Formato = { base: 16, largo: 7, relleno: ' ', prefijo: 'P' }

export const esFecha = (v: Valor | Suma): v is { fecha: string | null } => typeof v === 'object' && 'fecha' in v
export const esContador = (v: Valor | Suma): v is { contador: string; formato?: Formato; mas?: number } => typeof v === 'object' && 'contador' in v
export const esRegistro = (v: Valor | Suma): v is { registro: string; formato: Formato } => typeof v === 'object' && 'registro' in v
export const esSuma = (v: Valor | Suma): v is Suma => typeof v === 'object' && 'suma' in v

/** Escribe un número con un formato. El escritor de FoxPro hace exactamente lo mismo (gg_num en vfp.ts). */
export function formatear(n: number, f: Formato): string {
  return f.prefijo + Math.trunc(n).toString(f.base).toUpperCase().padStart(f.largo, f.relleno) + (f.sufijo ?? '')
}

/** Lee un valor formateado (la inversa de formatear), o null si no tiene ese formato. */
export function leerFormato(s: string, f: Formato): number | null {
  const sufijo = f.sufijo ?? ''
  if (!s.startsWith(f.prefijo) || !s.endsWith(sufijo)) return null
  const resto = s.slice(f.prefijo.length, s.length - sufijo.length).trim()
  const n = parseInt(resto, f.base)
  return Number.isFinite(n) && formatear(n, f) === s ? n : null
}

type Simple = string | number | boolean | null
export type Alta = { tabla: string; fila: Record<string, Simple> }
/** Un cambio con los contadores resueltos; las sumas quedan como { suma } porque dependen del valor del momento. */
export type CambioResuelto = { tabla: string; donde: Donde; campos: Record<string, Simple | Suma> }

function resolvedor(plan: Plan, contadores: Record<string, number>) {
  return (v: Valor): Simple => {
    if (esFecha(v)) return v.fecha
    if (esContador(v) || esRegistro(v)) {
      const nombre = esContador(v) ? v.contador : v.registro
      const base = contadores[nombre]
      if (base === undefined) throw new Error(`${plan.accion}: falta el contador ${nombre}`)
      const n = base + (esContador(v) ? (v.mas ?? 0) : 0)
      return v.formato ? formatear(n, v.formato) : n
    }
    return v
  }
}

/** Las altas del plan con los contadores ya resueltos: lo que quedaría escrito si los contadores valen eso. */
export function resolver(plan: Plan, contadores: Record<string, number>): Alta[] {
  const valor = resolvedor(plan, contadores)
  return plan.pasos.flatMap((p) =>
    p.tipo === 'alta' ? [{ tabla: p.tabla, fila: Object.fromEntries(Object.entries(p.fila).map(([k, v]) => [k, valor(v)])) }] : [])
}

/** Los cambios del plan con los contadores resueltos, en orden. */
export function resolverCambios(plan: Plan, contadores: Record<string, number>): CambioResuelto[] {
  const valor = resolvedor(plan, contadores)
  return plan.pasos.flatMap((p) =>
    p.tipo === 'cambio'
      ? [{ tabla: p.tabla, donde: p.donde, campos: Object.fromEntries(Object.entries(p.campos).map(([k, v]) => [k, esSuma(v) ? v : valor(v)])) }]
      : [])
}
