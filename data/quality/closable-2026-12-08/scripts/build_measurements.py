"""Write data/quality/closable-2026-12-08/pipeline-measurements.json from the GSE229159 evidence.

Usage (repository root): python -I data/quality/closable-2026-12-08/scripts/build_measurements.py [--check]
"""
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
OUT = ROOT / "data/quality/closable-2026-12-08/pipeline-measurements.json"
E = "data/internal-qc/closable-2026-12-08/GSE229159"
PINNED = ["PLAN.md", "run.py", "sensitivity.R", "crosswalk.tsv", "baseMean_check.tsv", "gate.json",
          "fit/sensitivity/metrics.json", "fit/sensitivity/by_symbol.tsv", "fit/sensitivity/largest_changes.tsv",
          "fit/sensitivity/sessionInfo.txt"]


def main():
    gate = json.loads((ROOT / E / "gate.json").read_text(encoding="utf-8"))
    m = json.loads((ROOT / E / "fit/sensitivity/metrics.json").read_text(encoding="utf-8"))
    assert gate["passed"] and gate["fields_beyond_tolerance"] == 0
    n = m["published_symbols"]
    note = (f"Sensitivity measured on 2026-12-08: refitting without the two libraries the authors excluded (PH20, control; PH01, seven-day; "
            f"recovered from the deposited counts and all 405 Table S1 baseMeans) on the registered filtered features gives logFC Pearson "
            f"{m['pearson']:.3f} and Spearman {m['spearman']:.3f} against the registered fit, the same sign for {m['signs_agree']:,} of {n:,} genes "
            f"({100 * m['sign_agreement_fraction']:.1f}%), and {m['sensitivity_calls']} FDR < 0.05 calls instead of {m['registered_calls']} "
            f"({m['lost']} lost, {m['gained']} gained) with 8 rather than 10 residual degrees of freedom. The registered output is unchanged. "
            f"On this computer the registered producer reproduced the registered table within the historical replay tolerance "
            f"(largest logFC difference {gate['max_abs_difference']['logFC']:.1e}), not byte for byte; the maintainer accepted that gate.")
    doc = {"schemaVersion": 1, "decidedAt": "2026-12-08",
           "basis": "Maintainer decision of 2026-12-08 to accept the historical replay tolerance for the GSE229159 exclusion sensitivity (PLAN.md, amendment 2).",
           "records": [{"datasetId": "rat_rph_noise_stress_gse229159", "checkId": "reviewed_source_model_limitations",
                        "scopes": [{"trackId": None, "contrastId": None}, {"trackId": None, "contrastId": "noise_stress_7d_vs_control"}],
                        "note": note, "evidence": [f"{E}/PLAN.md", f"{E}/gate.json", f"{E}/fit/sensitivity/metrics.json"],
                        "pins": {f"{E}/{p}": hashlib.sha256((ROOT / E / p).read_bytes()).hexdigest() for p in PINNED}}]}
    body = json.dumps(doc, indent=2, ensure_ascii=False) + "\n"
    if "--check" in sys.argv:
        if OUT.read_text(encoding="utf-8") != body:
            raise SystemExit("pipeline-measurements.json is stale")
        print("pipeline measurements current")
    else:
        OUT.write_text(body, encoding="utf-8", newline="\n")
        print("wrote", OUT.relative_to(ROOT))


if __name__ == "__main__":
    main()
