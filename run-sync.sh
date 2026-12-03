#!/bin/zsh
# Sincroniza Notion -> docs/data. El token se guarda en el Llavero de macOS.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export NOTION_TOKEN="${NOTION_TOKEN:-$(security find-generic-password -s notion-semana -w 2>/dev/null)}"
[ -z "$NOTION_TOKEN" ] && { echo "Falta el token (ejecuta ./install-mac.sh)"; exit 1; }
node scripts/sync-notion.mjs
