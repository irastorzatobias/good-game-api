import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { isSea } from 'node:sea'

export type Config = {
  sistema: string | null // carpeta Sistema_Local con los DBF
  sucursal: string // AR_SUCU de la que salen precios y stock
  puerto: number
  base: string // SQLite con los datos propios de la app
  contenido: string // promo, premios y avisos que edita el local
  pdfs: string | null // PDFs que guarda el sistema; por defecto "Factura Electronica" junto a la carpeta del sistema
  // Copias diarias de la base. Por defecto "Backup App" junto a la carpeta del sistema: así entra en el backup que
  // ya tenga el local de esa carpeta y no queda en el mismo lugar que la base.
  backups: string
  urlPublica: string | null // por donde la usa la app (túnel); el tablero de estado comprueba que responda
  // Carpeta del sistema en la que la API puede escribir (driver de FoxPro). Sin ella, la API no escribe en el sistema.
  // Mientras se prueba, apunta a una copia (C:\Huella\api), nunca a la carpeta en uso.
  escritura: string | null
  // Solo para probar en Mac o Linux: escribe a través del driver de FoxPro instalado en este prefijo de wine
  // (scripts/wine/preparar.sh). Sin él, la API escribe con el ayudante de Windows.
  wine: { prefijo: string } | null
  // Copia en la nube (Worker de Cloudflare) de lo que lee la app, para cuando el local está apagado. Sin ella, no se sube.
  // `replica`: además sube las tablas del sistema para la réplica (la misma API corriendo en un contenedor de Cloudflare).
  nube: { url: string; clave: string; replica: boolean } | null
}

// Instalado, todo vive junto al .exe; en desarrollo, en la carpeta del proyecto.
export const raiz = isSea() ? dirname(process.execPath) : process.cwd()
const ruta = (p: string) => (isAbsolute(p) ? p : resolve(raiz, p))
const archivo = ruta('config.json')

function leerJson(): Record<string, unknown> {
  return existsSync(archivo) ? JSON.parse(readFileSync(archivo, 'utf8').replace(/^﻿/, '')) : {}
}

function leerNube(v: unknown): Config['nube'] {
  if (!v) return null
  const { url, clave, replica } = v as Record<string, unknown>
  if (typeof url !== 'string' || typeof clave !== 'string' || !url || !clave) throw new Error('config.json: "nube" lleva { "url", "clave" }')
  return { url: url.replace(/\/+$/, ''), clave, replica: replica === true }
}

function leerWine(v: unknown): Config['wine'] {
  if (!v) return null
  const { prefijo } = v as Record<string, unknown>
  if (typeof prefijo !== 'string' || !prefijo) throw new Error('config.json: "wine" lleva { "prefijo" }')
  return { prefijo: ruta(prefijo) }
}

/** config.json junto al ejecutable (si no existe, valores por defecto); GG_SISTEMA y PORT lo pisan. */
export function leerConfig(): Config {
  const json = leerJson()
  const sistema = process.env.GG_SISTEMA ?? (json.sistema as string | undefined)
  return {
    sistema: sistema ? ruta(sistema) : null,
    sucursal: String(json.sucursal ?? '1'),
    puerto: Number(process.env.PORT ?? json.puerto ?? 8787),
    base: ruta(String(json.base ?? 'datos/app.db')),
    contenido: ruta(String(json.contenido ?? 'contenido.json')),
    pdfs: json.pdfs ? ruta(String(json.pdfs)) : sistema ? resolve(ruta(sistema), '..', 'Factura Electronica') : null,
    urlPublica: json.urlPublica === undefined ? 'https://gg-api.hiburger.club' : (json.urlPublica as string | null),
    escritura: json.escritura ? ruta(String(json.escritura)) : null,
    nube: leerNube(json.nube),
    wine: leerWine(json.wine),
    backups: json.backups ? ruta(String(json.backups)) : sistema ? resolve(ruta(sistema), '..', 'Backup App') : ruta('datos/backups'),
  }
}

/** Recuerda la carpeta del sistema para los próximos arranques. */
export function guardarSistema(carpeta: string) {
  writeFileSync(archivo, JSON.stringify({ ...leerJson(), sistema: carpeta }, null, 2))
}
