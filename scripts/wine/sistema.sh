#!/usr/bin/env bash
# Abre sistema.exe sobre una copia del sistema en el prefijo de wine de la API, para ver lo que grabó la API.
# Mismo prefijo que la API: los bloqueos de registros se ven entre los dos, como entre dos terminales.
# El prefijo tiene que tener el runtime de VFP6 (preparar.sh con VFP6_RUNTIME).
# Uso: scripts/wine/sistema.sh <prefijo> <carpeta de la copia>
set -euo pipefail
PREFIJO="${1:?Uso: sistema.sh <prefijo> <carpeta>}"
CARPETA="${2:?Uso: sistema.sh <prefijo> <carpeta>}"
[ -f "$CARPETA/sistema.exe" ] || { echo "No está sistema.exe en $CARPETA"; exit 1; }
cd "$CARPETA"
WINEPREFIX="$(cd "$PREFIJO" && pwd)" WINEDEBUG=-all exec wine sistema.exe
