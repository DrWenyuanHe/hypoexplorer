"""Which multiple-testing adjustment produced padj in GSE309435 Supplementary Tables 8 and 10?

The methods describe Bonferroni. The tables have DESeq2 columns (baseMean, log2FoldChange,
lfcSE, stat, pvalue, padj), and DESeq2's default is Benjamini-Hochberg over the genes kept
by independent filtering. For each table this script deduplicates rows by Ensembl ID
(the tables repeat some IDs across gene labels with identical statistics), ranks by
pvalue, and tests three hypotheses against every row:

- Bonferroni: padj = min(1, p * m) for one m.
- Holm: padj = cumulative max of (m - k + 1) * p_(k), capped at 1, for one m.
- BH: padj = cumulative min from the bottom of p_(k) * m / k, capped at 1, for one m.

The table is assumed to hold the k smallest P values of the test family, which is what
a padj cutoff on a full results table produces. That assumption is checked: the largest
padj in the table must be below the reported cutoff. The family size m is solved from
the rows and then every row is checked at a relative tolerance of 1e-9.

Usage: python -I check_adjustment.py "<Sup Table dir>" > adjustment.json
"""
import json
import sys
from pathlib import Path

import openpyxl

REL = 1e-9


def load(path):
    rows = list(openpyxl.load_workbook(path, read_only=True, data_only=True).worksheets[0].iter_rows(values_only=True))
    head, body = rows[0], rows[1:]
    ix = {h: i for i, h in enumerate(head)}
    by_id, conflicts = {}, 0
    for r in body:
        key = r[ix["Ensembl_ID"]]
        stats = (float(r[ix["pvalue"]]), float(r[ix["padj"]]))
        if key in by_id and by_id[key] != stats:
            conflicts += 1
        by_id.setdefault(key, stats)
    return len(body), by_id, conflicts


def close(a, b):
    return abs(a - b) <= REL * max(abs(a), abs(b), 1e-300)


def fit(ps, qs, method):
    """Solve m from the rows where the adjustment cannot be a running min/max or a cap, then test all rows."""
    n = len(ps)
    if method == "bonferroni":
        cands = [q / p for p, q in zip(ps, qs) if p > 0 and q < 1]
    elif method == "holm":
        cands = [q / p + k for k, (p, q) in enumerate(zip(ps, qs)) if p > 0 and q < 1]  # q = (m-k)p, k 0-based
    else:
        cands = [q / p * (k + 1) for k, (p, q) in enumerate(zip(ps, qs)) if p > 0 and q < 1]
    cands.sort()
    best = None
    for m in sorted({round(c) for c in cands if c >= n}):
        if method == "bonferroni":
            pred = [min(1.0, p * m) for p in ps]
        elif method == "holm":
            pred, run = [], 0.0
            for k, p in enumerate(ps):
                run = max(run, (m - k) * p)
                pred.append(min(1.0, run))
        else:
            pred, run = [0.0] * n, 1.0
            for k in range(n - 1, -1, -1):
                run = min(run, ps[k] * m / (k + 1))
                pred[k] = min(1.0, run)
        hits = sum(close(a, b) for a, b in zip(pred, qs))
        if best is None or hits > best["rows_matching"]:
            best = {"m": m, "rows_matching": hits, "rows": n,
                    "max_relative_error": max(abs(a - b) / max(abs(b), 1e-300) for a, b in zip(pred, qs))}
    ratios = [q / p for p, q in zip(ps, qs) if p > 0 and q < 1]
    best["adjusted_to_raw_ratio_range"] = [min(ratios), max(ratios)] if ratios else None
    return best


def main(folder):
    out = {}
    for table in ("8", "10"):
        rows, by_id, conflicts = load(Path(folder) / f"Supplementary Table {table}.xlsx")
        pairs = sorted(by_id.values())
        ps, qs = [p for p, _ in pairs], [q for _, q in pairs]
        monotone = all(qs[i] <= qs[i + 1] + 1e-300 for i in range(len(qs) - 1))
        out[f"table_{table}"] = {
            "rows": rows, "distinct_ensembl_ids": len(by_id), "duplicate_ids_with_different_statistics": conflicts,
            "max_padj": max(qs), "padj_nondecreasing_in_pvalue": monotone,
            "fits": {m: fit(ps, qs, m) for m in ("bonferroni", "holm", "bh")},
        }
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main(sys.argv[1])
