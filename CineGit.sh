#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

if [ ! -d "node_modules" ]; then
  npm install --legacy-peer-deps
fi

if [ ! -f "dist/index.html" ]; then
  npm run build
fi

(sleep 2 && (command -v xdg-open >/dev/null && xdg-open http://localhost:3000 || command -v open >/dev/null && open http://localhost:3000)) >/dev/null 2>&1 &
exec node server.ts
