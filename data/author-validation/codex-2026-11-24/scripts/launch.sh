#!/usr/bin/env bash
# Detached entry point: runs every dataset in all.txt, six at a time by default.
S="$(cd "$(dirname "$0")" && pwd)"
# The pass ran Node 24.22.1 from a local install; set NODE_DIR to put such an install first on PATH.
if [ -n "${NODE_DIR:-}" ]; then export PATH="$NODE_DIR:$PATH"; fi
bash "$S/run_wave.sh" "$S/${1:-all.txt}" "${2:-6}" > "$S/../logs/run.out" 2>&1
