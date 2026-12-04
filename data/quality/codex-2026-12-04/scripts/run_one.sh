#!/usr/bin/env bash
# Worker then refuter for one dataset; skips steps whose outputs already exist.
set -u
# WT is the repository checkout holding this script unless HYPOEXPLORER_CHECKOUT names another.
id="$1"; WT="${HYPOEXPLORER_CHECKOUT:-$(cd "$(dirname "$0")/../../../.." && pwd)}"; D="$WT/data/quality/codex-2026-12-04"
LOG="$D/logs"; mkdir -p "$LOG" "$D/findings" "$D/verdicts" "$D/corrected"
read -r cat acc < <(node -e "const q=require(process.argv[1]);const x=q.find(e=>e.datasetId===process.argv[2]);console.log(x.category,x.accession)" "$D/queue.json" "$id")
mkdir -p "$WT/data/internal-qc/codex-2026-12-04/$acc"
fill(){ sed -e "s/{{DATASET_ID}}/$id/g" -e "s/{{CATEGORY}}/$cat/g" -e "s/{{ACCESSION}}/$acc/g" "$1"; }
cx(){ codex exec -m gpt-6.2-astra -c 'model_reasoning_effort="xhigh"' -s workspace-write \
  -c 'sandbox_workspace_write.network_access=true' -C "$WT" --output-schema "$D/result.schema.json" "$@"; }
if [ ! -s "$D/findings/$id.json" ]; then
  echo "$(date -Is) worker start $id" >> "$LOG/progress.log"
  cx -o "$LOG/$id.worker.json" "$(fill "$D/WORKER_PROMPT.md")" > "$LOG/$id.worker.log" 2>&1 </dev/null
  echo "$(date -Is) worker exit=$? $id" >> "$LOG/progress.log"
fi
if [ -s "$D/findings/$id.json" ] && [ ! -s "$D/verdicts/$id.json" ]; then
  echo "$(date -Is) refuter start $id" >> "$LOG/progress.log"
  cx -o "$LOG/$id.refuter.json" "$(fill "$D/REFUTER_PROMPT.md")" > "$LOG/$id.refuter.log" 2>&1 </dev/null
  echo "$(date -Is) refuter exit=$? $id" >> "$LOG/progress.log"
fi
