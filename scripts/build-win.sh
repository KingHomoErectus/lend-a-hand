#!/bin/bash
# Builds dist/Lend-a-Hand-Setup.exe. Works on Linux (needs Wine) and Windows (Git Bash).
set -e
cd "$(dirname "$0")/.."
rm -rf dist/app
mkdir -p dist/app
cp -r src package.json package-lock.json dist/app/
# Only what the app needs, in its Windows flavour.
(cd dist/app && npm ci --omit=dev --os=win32 --cpu=x64 --ignore-scripts --no-audit --no-fund)
node -e '
  const fs = require("fs"), f = "dist/app/package.json", p = JSON.parse(fs.readFileSync(f));
  delete p.devDependencies; delete p.scripts;
  fs.writeFileSync(f, JSON.stringify(p, null, 2));'
rm -f dist/app/package-lock.json
npx electron-builder --win --x64 --config electron-builder.yml \
  -c.electronVersion="$(node -p 'require("electron/package.json").version')"
ls -la dist/*.exe
