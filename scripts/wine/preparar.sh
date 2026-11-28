#!/usr/bin/env bash
# Prepara un prefijo de wine para que la API escriba en una copia del sistema desde Mac o Linux (config "wine").
# Instala el driver oficial de FoxPro (VFPOLEDB, de Microsoft) y compila windows/vfp-host.c en C:\gg\vfp-host.exe.
#
# Uso: scripts/wine/preparar.sh <prefijo> [VFPOLEDBSetup.msi]
#   Sin el .msi lo baja del archivo de web.archive.org (Microsoft ya no lo publica) y controla que sea el original.
#   Requiere wine y mingw-w64 (brew install --cask wine-stable; brew install mingw-w64).
#   Opcional: VFP6_RUNTIME=<carpeta con Vfp6r.dll y Vfp6renu.dll> para poder abrir también sistema.exe en el prefijo.
set -euo pipefail

PREFIJO="${1:?Uso: preparar.sh <prefijo> [VFPOLEDBSetup.msi]}"
MSI="${2:-}"
URL='https://web.archive.org/web/2020id_/https://download.microsoft.com/download/b/f/b/bfbfa4b8-7f91-4649-8dab-9a6476360365/VFPOLEDBSetup.msi'
SHA256='741a707a3b2535d166cbe4e29c4b267f614f23514e04782b79f8e7b8c822c736'
RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
export WINEPREFIX="$(mkdir -p "$PREFIJO" && cd "$PREFIJO" && pwd)" WINEDEBUG=-all

command -v wine >/dev/null || { echo 'Falta wine'; exit 1; }
command -v i686-w64-mingw32-gcc >/dev/null || { echo 'Falta mingw-w64 (i686-w64-mingw32-gcc)'; exit 1; }

if [ -z "$MSI" ]; then
  MSI="$(mktemp -d)/VFPOLEDBSetup.msi"
  echo "Bajando el driver de $URL"
  curl -fsSL -o "$MSI" "$URL"
fi
echo "$SHA256  $MSI" | shasum -a 256 -c - >/dev/null || { echo "El .msi no es el original de Microsoft (sha256 distinto)"; exit 1; }

echo "Prefijo: $WINEPREFIX"
wineboot -i >/dev/null 2>&1
wine msiexec /i "$MSI" /qn ALLUSERS=1 >/dev/null 2>&1
wine reg query 'HKCR\VFPOLEDB.1' >/dev/null 2>&1 || { echo 'El driver no quedó registrado'; exit 1; }

mkdir -p "$WINEPREFIX/drive_c/gg"
i686-w64-mingw32-gcc -municode -O2 -o "$WINEPREFIX/drive_c/gg/vfp-host.exe" "$RAIZ/windows/vfp-host.c" -lole32 -loleaut32 -luuid

if [ -n "${VFP6_RUNTIME:-}" ]; then
  cp "$VFP6_RUNTIME"/[Vv]fp6r*.dll "$WINEPREFIX/drive_c/windows/syswow64/"
  echo 'Runtime de VFP6 copiado: sistema.exe puede correr en este prefijo (scripts/wine/sistema.sh).'
fi

echo "Listo. En config.json: \"wine\": { \"prefijo\": \"$WINEPREFIX\" } y \"escritura\" apuntando a la copia del sistema."
