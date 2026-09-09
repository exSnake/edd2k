#!/bin/sh
# Builds dist/edd2k-<version>.zip with only the files Chrome needs.
set -eu
cd "$(dirname "$0")/.."
version=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' manifest.json | head -1)
mkdir -p dist
out="dist/edd2k-$version.zip"
rm -f "$out"
zip -q -r "$out" manifest.json background.js popup.html popup.css popup.js lib images LICENSE
echo "$out"
