#!/bin/zsh
# Instalación en macOS: guarda el token en el Llavero, programa la sincronización
# (lunes y jueves 07:00, y al iniciar sesión) y abre la web.
set -e
cd "$(dirname "$0")"
DIR="$PWD"
command -v node >/dev/null || { echo "Instala Node: brew install node"; exit 1; }

if ! security find-generic-password -s notion-semana >/dev/null 2>&1; then
  echo -n "Pega el token de la integración de Notion (no se verá): "
  read -rs TOKEN; echo
  security add-generic-password -a "$USER" -s notion-semana -w "$TOKEN"
fi

LABEL="com.notion-semana.sync"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/zsh</string><string>$DIR/run-sync.sh</string></array>
  <key>RunAtLoad</key><true/>
  <key>StartCalendarInterval</key><array>
    <dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>7</integer><key>Minute</key><integer>0</integer></dict>
    <dict><key>Weekday</key><integer>4</integer><key>Hour</key><integer>7</integer><key>Minute</key><integer>0</integer></dict>
  </array>
  <key>StandardOutPath</key><string>$DIR/sync.log</string>
  <key>StandardErrorPath</key><string>$DIR/sync.log</string>
</dict></plist>
PL
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Sincronizando ahora…"
./run-sync.sh && open docs/index.html
