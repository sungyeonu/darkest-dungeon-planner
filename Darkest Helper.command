#!/bin/sh
# Double-click to open the Darkest Dungeon helper in your browser.
cd "$(dirname "$0")" || exit 1
node --env-file-if-exists=.env src/web.mjs --open || {
  echo
  read -r -p "Press Enter to close..." _
}
