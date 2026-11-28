// Traduce un plan a un script de Visual FoxPro que corre dentro del driver oficial (VFPOLEDB, con EXECSCRIPT):
// el mismo motor que usa sistema.exe, así que los índices (.CDX) y los bloqueos quedan como los deja el sistema.
//
// El script toma cada contador con RLOCK (espera hasta 30 segundos si otra terminal lo tiene), lo usa y lo avanza; agrega
// los registros en el orden del plan y al final libera. Si algo falla, marca como borrados los registros que llegó a
// agregar (lo mismo que hace sistema.exe al corregir un comprobante) y devuelve el error.
// Un contador ya avanzado no se devuelve: queda un número salteado, nunca uno repetido.

import { esContador, esFecha, esRegistro, esSuma, type Donde, type Formato, type Plan, type Suma, type Valor } from './plan.ts'

/** Literal de texto de FoxPro: elige un delimitador que no aparezca en el texto. */
export function texto(s: string): string {
  if (!s.includes(']')) return `[${s}]`
  if (!s.includes('"')) return `"${s}"`
  if (!s.includes("'")) return `'${s}'`
  return [...s].map((c) => `CHR(${c.charCodeAt(0)})`).join('+')
}

function numero(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`Número inválido: ${n}`)
  const s = String(n)
  return /e/i.test(s) ? n.toFixed(6).replace(/\.?0+$/, '') : s
}

const variable = (nombre: string) => {
  if (!/^[a-z][a-z0-9_]*$/i.test(nombre)) throw new Error(`Nombre de contador inválido: ${nombre}`)
  return `m.gg_${nombre}`
}

const formato = (f: Formato, v: string) =>
  `gg_num(${v}, ${f.base}, ${f.largo}, ${texto(f.relleno)}, ${texto(f.prefijo)})${f.sufijo ? ` + ${texto(f.sufijo)}` : ''}`

function valor(v: Valor): string {
  if (typeof v === 'string') return texto(v)
  if (typeof v === 'number') return numero(v)
  if (typeof v === 'boolean') return v ? '.T.' : '.F.'
  if (esFecha(v)) {
    if (v.fecha === null) return '{}'
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.fecha)) throw new Error(`Fecha inválida: ${v.fecha}`)
    return `{^${v.fecha}}`
  }
  if (esContador(v) || esRegistro(v)) {
    const nombre = esContador(v) ? v.contador : v.registro
    const mas = esContador(v) && v.mas ? ` + ${numero(v.mas)}` : ''
    const n = `(${variable(nombre)}${mas})`
    return v.formato ? formato(v.formato, n) : n
  }
  throw new Error(`Valor inválido: ${JSON.stringify(v)}`)
}

const tablaValida = (t: string) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(t)) throw new Error(`Tabla inválida: ${t}`)
  return t
}
const campoValido = (c: string) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(c)) throw new Error(`Campo inválido: ${c}`)
  return c
}

/**
 * Controla que cada texto entre en su campo (FoxPro lo recortaría sin avisar): el largo sale de la tabla misma, así que
 * las acciones no repiten la estructura del sistema. Se controla todo antes del primer paso, para que un texto largo no
 * consuma un número de comprobante.
 */
function controlLargos(plan: Plan): string[] {
  const porTabla = new Map<string, [string, string][]>()
  for (const p of plan.pasos) {
    const fila = p.tipo === 'alta' ? p.fila : p.tipo === 'cambio' ? p.campos : null
    if (!fila) continue
    const t = tablaValida(p.tabla)
    for (const [c, v] of Object.entries(fila)) if (typeof v === 'string') porTabla.set(t, [...(porTabla.get(t) ?? []), [campoValido(c), v]])
  }
  return [...porTabla].flatMap(([t, campos], n) => [
    `* largos de ${t}`,
    'IF EMPTY(gg_err)',
    `  USE ${t} IN 0 SHARED AGAIN ALIAS gg_l${n}`,
    ...campos.flatMap(([c, v]) => [
      `  IF EMPTY(gg_err) AND LEN(${texto(v)}) > FSIZE(${texto(c)}, 'gg_l${n}')`,
      `    gg_err = ${texto(`${t}.${c}: el texto es más largo que el campo`)}`,
      '  ENDIF',
    ]),
    `  USE IN SELECT('gg_l${n}')`,
    'ENDIF',
  ])
}

/**
 * Deja `alias` en el ÚNICO registro vigente que coincide con `donde`; si no hay ninguno o hay más de uno, anota el error
 * (nunca se toca un registro que no sea el esperado). El texto se compara con el largo del campo.
 */
function ubicar(alias: string, t: string, donde: Donde, i: number) {
  const pares = Object.entries(donde)
  const claves = pares.map((_, n) => `lcK${i}_${n}`)
  const lineas = [
    ...pares.map(([c, v], n) =>
      typeof v === "number" ? `  ${claves[n]} = ${numero(v)}`
        : typeof v === "boolean" ? `  ${claves[n]} = ${v ? '.T.' : '.F.'}`
        : `  ${claves[n]} = PADR(${texto(String(v))}, LEN(${alias}.${campoValido(c)}))`),
    `  SELECT ${alias}`,
    `  LOCATE FOR ${pares.map(([c], n) => `${campoValido(c)} == m.${claves[n]}`).join(' AND ')} AND !DELETED()`,
    '  IF !FOUND()',
    `    gg_err = ${texto(`No se encontró el registro en ${t}`)}`,
    '  ELSE',
    `    lnU${i} = RECNO()`,
    '    CONTINUE',
    '    IF FOUND()',
    `      gg_err = ${texto(`Hay más de un registro que coincide en ${t}`)}`,
    '    ELSE',
    `      GO lnU${i}`,
    '    ENDIF',
    '  ENDIF',
  ]
  return { lineas, locales: [`lnU${i}`, ...claves] }
}

/** Valor de un REPLACE: una suma se aplica sobre lo que tiene el registro en ese momento. */
const asignacion = (campo: string, v: Valor | Suma) => (esSuma(v) ? `${campo} WITH ${campo} + ${numero(v.suma)}` : `${campo} WITH ${valor(v)}`)

/**
 * El script para EXECSCRIPT. Devuelve (RETURN) {"ok":true,"contadores":{...}} o {"ok":false,"error":"..."}.
 *
 * El driver no tiene TRY/CATCH, ERROR ni STRTOFILE ("Feature is not available"), así que los errores se atrapan con
 * ON ERROR: guarda el primer mensaje en gg_err y cada paso corre solo si todavía no hubo ninguno. Al final, con error o
 * sin él, se liberan los bloqueos y se cierran las tablas; un error sin atrapar los dejaría tomados.
 */
export function scriptVfp(plan: Plan): string {
  const altas = plan.pasos.filter((p) => p.tipo === 'alta').length
  const contadores = plan.pasos.flatMap((p) =>
    p.tipo === 'contador' || p.tipo === 'siguiente' ? [p.nombre]
    : p.tipo === 'alta' ? Object.values(p.fila).flatMap((v) => (esRegistro(v) ? [v.registro] : []))
    : [])
  const l: string[] = [
    `* good-game-api: ${plan.accion.replace(/[\r\n]/g, ' ')}`,
    'LOCAL lcRes, lnI, lnAltas',
    `LOCAL laAltas[${Math.max(altas, 1)}, 2]`,
    'PRIVATE gg_err',
    ...contadores.map((c) => `${variable(c)} = 0`),
    'lnAltas = 0',
    "gg_err = ''",
    'SET EXCLUSIVE OFF',
    'SET MULTILOCKS ON',
    'SET REPROCESS TO 30 SECONDS',
    'SET DELETED OFF',
    'SET SAFETY OFF',
    'SET NULL OFF',
    'ON ERROR gg_err = IIF(EMPTY(gg_err), MESSAGE(), gg_err)',
    ...controlLargos(plan),
  ]
  const abiertas = new Set<string>()
  // Cambios a restaurar si algo falla (en orden inverso) y las variables que usan.
  const deshacer: string[] = []
  const locales: string[] = []
  const iniciales: string[] = []
  plan.pasos.forEach((p, i) => {
    if (p.tipo === 'contador') {
      const alias = `gg_k${i}`
      const v = variable(p.nombre)
      const u = p.donde ? ubicar(alias, tablaValida(p.tabla), p.donde, i) : null
      if (u) locales.push(...u.locales)
      l.push(
        `* contador ${p.nombre}: ${p.tabla}.${p.campo}`,
        'IF EMPTY(gg_err)',
        `  USE ${tablaValida(p.tabla)} IN 0 SHARED AGAIN ALIAS ${alias}`,
        ...(u ? u.lineas : [`  GO TOP IN ${alias}`]),
        `  IF EMPTY(gg_err) AND !RLOCK('${alias}')`,
        `    gg_err = ${texto(`No se pudo bloquear ${p.tabla}: otra terminal lo tiene tomado`)}`,
        '  ENDIF',
        '  IF EMPTY(gg_err)',
        `    ${v} = ${alias}.${p.campo}`,
        `    REPLACE ${p.campo} WITH ${v} + 1 IN ${alias}`,
        '  ENDIF',
        'ENDIF',
      )
      abiertas.add(alias)
    } else if (p.tipo === 'siguiente') {
      const alias = `gg_s${i}`
      const v = variable(p.nombre)
      const campo = campoValido(p.campo)
      if (p.periodo) {
        const fecha = (f: string) => valor({ fecha: f })
        l.push(
          `* siguiente ${p.nombre}: ${p.tabla}.${campo} entre ${p.periodo.desde} y ${p.periodo.hasta}`,
          'IF EMPTY(gg_err)',
          `  USE ${tablaValida(p.tabla)} IN 0 SHARED AGAIN ALIAS ${alias}`,
          `  SELECT ${alias}`,
          `  lnMax${i} = 0`,
          `  CALCULATE MAX(VAL(TRANSFORM(${campo}))) FOR BETWEEN(${campoValido(p.periodo.fecha)}, ${fecha(p.periodo.desde)}, ${fecha(p.periodo.hasta)}) AND !DELETED() TO lnMax${i}`,
          `  ${v} = 1 + IIF(EMPTY(lnMax${i}), 0, lnMax${i})`,
          'ENDIF',
        )
        locales.push(`lnMax${i}`)
        abiertas.add(alias)
        return
      }
      if (!p.tag) throw new Error(`siguiente ${p.nombre}: falta el índice`)
      l.push(
        `* siguiente ${p.nombre}: ${p.tabla}.${campo} (último por ${p.tag})`,
        'IF EMPTY(gg_err)',
        `  USE ${tablaValida(p.tabla)} IN 0 SHARED AGAIN ALIAS ${alias} ORDER TAG ${campoValido(p.tag)}`,
        ...(p.prefijo
          ? [
            // Como sistema.exe: se busca el primero del prefijo siguiente (el mismo con el último carácter uno más) y se
            // retrocede uno.
            `  SELECT ${alias}`,
            '  SET NEAR ON',
            `  SEEK ${p.prefijo.length > 1 ? `${texto(p.prefijo.slice(0, -1))} + ` : ''}CHR(ASC(${texto(p.prefijo.slice(-1))}) + 1)`,
            '  SET NEAR OFF',
            `  IF EOF('${alias}')`,
            '    GO BOTTOM',
            '  ELSE',
            '    SKIP -1',
            '  ENDIF',
            // El prefijo es el de la clave del índice (el código de cliente lo lleva adentro; el de artículo, en AR_SUCU).
            `  ${v} = 1 + IIF(!BOF() AND !EOF() AND LEFT(EVALUATE(KEY()), ${p.prefijo.length}) == ${texto(p.prefijo)}, VAL(SUBSTR(EVALUATE(KEY()), ${p.prefijo.length + 1})), 0)`,
          ]
          : [`  GO BOTTOM IN ${alias}`, `  ${v} = 1 + IIF(EOF('${alias}'), 0, VAL(TRANSFORM(${alias}.${campoValido(p.campo)})))`]),
        'ENDIF',
      )
      abiertas.add(alias)
    } else if (p.tipo === 'cambio') {
      // Se ubica el registro (uno solo, vigente), se guardan sus valores y se cambia; si después algo falla, se restauran.
      const t = tablaValida(p.tabla)
      const alias = `gg_c${i}`
      const campos = Object.keys(p.campos).map(campoValido)
      if (!Object.keys(p.donde).length || !campos.length) throw new Error(`Cambio en ${t} sin registro o sin campos`)
      const u = ubicar(alias, t, p.donde, i)
      l.push(
        `* cambio en ${t}`,
        'IF EMPTY(gg_err)',
        `  USE ${t} IN 0 SHARED AGAIN ALIAS ${alias}`,
        ...u.lineas,
        '  IF EMPTY(gg_err)',
        `    lnRec${i} = RECNO('${alias}')`,
        `    IF !RLOCK('${alias}')`,
        `      gg_err = ${texto(`No se pudo bloquear ${t}: otra terminal lo tiene tomado`)}`,
        '    ELSE',
        `      SCATTER FIELDS ${campos.join(', ')} TO laV${i}`,
        `      REPLACE ${campos.map((c) => asignacion(c, p.campos[c])).join(', ')} IN ${alias}`,
        `      llHecho${i} = EMPTY(gg_err)`,
        '    ENDIF',
        '  ENDIF',
        'ENDIF',
      )
      deshacer.unshift(`IF llHecho${i}`, `  SELECT ${alias}`, `  GO lnRec${i}`, `  GATHER FROM laV${i} FIELDS ${campos.join(', ')}`, 'ENDIF')
      locales.push(`lnRec${i}`, `llHecho${i}`, `laV${i}[1]`, ...u.locales)
      iniciales.push(`llHecho${i} = .F.`)
      abiertas.add(alias)
    } else {
      const t = tablaValida(p.tabla)
      // Los campos con el número de registro se completan después del INSERT, cuando ya se sabe cuál es.
      const campos = Object.keys(p.fila).map(campoValido).filter((c) => !esRegistro(p.fila[c]))
      const porRegistro = Object.entries(p.fila).flatMap(([c, v]) => (esRegistro(v) ? [[c, v] as const] : []))
      l.push(
        'IF EMPTY(gg_err)',
        `  IF !USED(${texto(t)})`,
        // Puede estar abierta con otro alias por un paso anterior (siguiente, cambio): sin AGAIN, "File is in use".
        `    USE ${t} IN 0 SHARED AGAIN ALIAS ${t}`,
        '  ENDIF',
        '  IF EMPTY(gg_err)',
        `    INSERT INTO ${t} (${campos.join(', ')}) VALUES (${campos.map((c) => valor(p.fila[c])).join(', ')})`,
        '  ENDIF',
        // Solo se anota si entró: con error, RECNO() sería el registro de otro.
        '  IF EMPTY(gg_err)',
        '    lnAltas = lnAltas + 1',
        `    laAltas[lnAltas, 1] = ${texto(t)}`,
        `    laAltas[lnAltas, 2] = RECNO(${texto(t)})`,
        ...porRegistro.flatMap(([c, v]) => [`    ${variable(v.registro)} = RECNO(${texto(t)})`, `    REPLACE ${c} WITH ${valor(v)} IN ${t}`]),
        '  ENDIF',
        'ENDIF',
      )
      abiertas.add(t)
    }
  })
  // Las variables de los cambios se declaran al principio, antes de usarlas.
  if (locales.length) l.splice(2, 0, `LOCAL ${locales.join(', ')}`)
  l.splice(l.indexOf("gg_err = ''") + 1, 0, ...iniciales)
  const json = contadores.map((c) => `'"${c}":' + TRANSFORM(${variable(c)})`).join(" + ',' + ")
  l.push(
    'IF EMPTY(gg_err)',
    `  lcRes = '{"ok":true,"contadores":{' + ${json || "''"} + '}}'`,
    'ELSE',
    '  lcRes = \'{"ok":false,"error":\' + gg_json(gg_err) + \'}\'',
    '  FOR lnI = 1 TO lnAltas',
    '    GO laAltas[lnI, 2] IN (laAltas[lnI, 1])',
    '    DELETE IN (laAltas[lnI, 1])',
    '  ENDFOR',
    ...deshacer.map((x) => '  ' + x),
    'ENDIF',
    'UNLOCK ALL',
    ...[...abiertas].map((a) => `USE IN SELECT(${texto(a)})`),
    'ON ERROR',
    'RETURN lcRes',
    '',
    // Igual que formatear() en plan.ts.
    'FUNCTION gg_num(tnValor, tnBase, tnLargo, tcRelleno, tcPrefijo)',
    '  LOCAL lcOut, lnV',
    "  lcOut = ''",
    '  lnV = INT(tnValor)',
    '  DO WHILE lnV > 0',
    "    lcOut = SUBSTR('0123456789ABCDEF', MOD(lnV, tnBase) + 1, 1) + lcOut",
    '    lnV = INT(lnV / tnBase)',
    '  ENDDO',
    '  IF EMPTY(lcOut)',
    "    lcOut = '0'",
    '  ENDIF',
    '  RETURN tcPrefijo + PADL(lcOut, tnLargo, tcRelleno)',
    'ENDFUNC',
    '',
    'FUNCTION gg_json(tcTexto)',
    "  RETURN '\"' + STRTRAN(STRTRAN(STRTRAN(STRTRAN(tcTexto, '\\', '\\\\'), '\"', '\\\"'), CHR(13), ' '), CHR(10), ' ') + '\"'",
    'ENDFUNC',
  )
  return l.join('\r\n')
}
