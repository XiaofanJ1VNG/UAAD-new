#!/bin/bash
set -e
cd "$(dirname "$0")/../.."
if ! command -v node >/dev/null 2>&1; then
  printf '\nUAAD Content Manager requires Node.js 18 or later. Install it from https://nodejs.org/ and open this file again.\n'
  read -r -p "Press Return to close..."
  exit 1
fi
exec node tools/content-manager/server.cjs --open
