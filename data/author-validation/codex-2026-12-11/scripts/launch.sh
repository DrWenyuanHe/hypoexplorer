#!/usr/bin/env bash
# Detached entry point: runs every dataset in the named list (default all.txt), seven at a time.
S="$(cd "$(dirname "$0")" && pwd)"
if [ -n "${NODE_DIR:-}" ]; then export PATH="$NODE_DIR:$PATH"; fi
mkdir -p "$S/../logs"
bash "$S/run_wave.sh" "$S/${1:-all.txt}" "${2:-7}" > "$S/../logs/run-${1:-all.txt}.out" 2>&1
