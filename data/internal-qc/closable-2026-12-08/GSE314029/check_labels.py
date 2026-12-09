"""Expression check of the GSE314029 Gr2/Gr4 label conflict; see PLAN.md in this folder.

Usage (repository root):  python -I data/internal-qc/closable-2026-12-08/GSE314029/check_labels.py > .../labels.json
"""
import gzip
import hashlib
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
from scipy.stats import pearsonr, spearmanr

ROOT = Path(__file__).resolve().parents[4]
COUNTS = ROOT / "geo_replication/datasets/GSE314029_mmus_hypothalamus_glp1agonist/raw/GSE314029_lani_bulk_counts.tsv.gz"
SOFT = ROOT / "data/internal-qc/replication-2026-09-05/round4-d/sources/GSE314029_family.soft.gz"
TITLE = re.compile(r"^(Vhcl|Gr2|Gr3|Gr4)_(.+)_(Hy|Liv|WAT|Quad|BS)$")


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def samples():
    out, title = {}, None
    for line in gzip.open(SOFT, "rt", encoding="utf-8"):
        if line.startswith("!Sample_title"):
            title = line.split("= ", 1)[1].strip()
        elif line.startswith("!Sample_description = Library name:"):
            lib = line.split(":", 1)[1].strip()
            m = TITLE.match(title)
            if m:
                out["Sample_" + lib] = {"arm": m.group(1), "animal": m.group(2), "tissue": m.group(3), "title": title}
    return out


def main():
    meta = samples()
    with gzip.open(COUNTS, "rt") as handle:
        head = handle.readline().rstrip("\n").split("\t")
        data = np.loadtxt(handle, delimiter="\t", usecols=range(1, len(head)), dtype=float)
    cols = head[1:]
    missing = [c for c in cols if c not in meta]
    result = {"inputs": {"counts": {"path": str(COUNTS.relative_to(ROOT)).replace("\\", "/"), "sha256": sha(COUNTS)},
                         "soft": {"path": str(SOFT.relative_to(ROOT)).replace("\\", "/"), "sha256": sha(SOFT)}},
              "libraries": len(cols), "libraries_without_title": missing, "tissues": {}}
    for tissue in ("Hy", "Liv", "WAT", "Quad", "BS"):
        idx = [i for i, c in enumerate(cols) if c in meta and meta[c]["tissue"] == tissue]
        sub = data[:, idx]
        cpm = sub / sub.sum(axis=0) * 1e6
        keep = (cpm >= 1).sum(axis=1) >= len(idx) / 2
        logcpm = np.log2(cpm[keep] + 1)
        animals = defaultdict(list)
        for j, i in enumerate(idx):
            m = meta[cols[i]]
            animals[(m["arm"], m["animal"])].append(j)
        arm_animals = defaultdict(list)
        for (arm, _), js in animals.items():
            arm_animals[arm].append(logcpm[:, js].mean(axis=1))
        mean = {arm: np.mean(v, axis=0) for arm, v in arm_animals.items()}
        g3 = mean["Gr3"] - mean["Vhcl"]
        diff = mean["Gr2"] - mean["Gr4"]
        top = np.argsort(-np.abs(g3))[:500]

        def corr(a, b):
            return {"pearson": float(pearsonr(a, b)[0]), "spearman": float(spearmanr(a, b)[0])}

        result["tissues"][tissue] = {
            "libraries": len(idx), "animals_per_arm": {a: len(v) for a, v in sorted(arm_animals.items())},
            "genes_kept": int(keep.sum()),
            "gr2_minus_gr4_vs_gr3_minus_vhcl": corr(diff, g3),
            "gr2_minus_gr4_vs_gr3_minus_vhcl_top500": corr(diff[top], g3[top]),
            "gr2_minus_vhcl_vs_gr3_minus_vhcl": corr(mean["Gr2"] - mean["Vhcl"], g3),
            "gr4_minus_vhcl_vs_gr3_minus_vhcl": corr(mean["Gr4"] - mean["Vhcl"], g3),
        }
    rho = [t["gr2_minus_gr4_vs_gr3_minus_vhcl"]["spearman"] for t in result["tissues"].values()]
    same_sign = all(r > 0 for r in rho) or all(r < 0 for r in rho)
    strong = sum(abs(r) >= 0.1 for r in rho)
    if same_sign and strong >= 3:
        result["outcome"] = "corroborates_workbook" if rho[0] > 0 else "corroborates_biosample"
    else:
        result["outcome"] = "inconclusive"
    json.dump(result, sys.stdout, indent=2)
    print()


if __name__ == "__main__":
    main()
