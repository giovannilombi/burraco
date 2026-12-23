#!/bin/sh
# Uso: OUT=cartella-screenshot [BASE=https://…] sh scripts/e2e.sh [e2e|e2e-timer]
T=${1:-e2e}
npx esbuild scripts/$T.ts --bundle --platform=node --format=esm --packages=external --outfile=node_modules/.$T.mjs --log-level=error && node node_modules/.$T.mjs
