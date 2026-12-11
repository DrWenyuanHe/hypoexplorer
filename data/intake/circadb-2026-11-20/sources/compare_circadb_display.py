"""External check: does CircaDB display the same values as the retained source files?

For GSE54650 (assay 7), GSE70384 (assay 13) and Panda 2002 gcrma (assay 24)
this compares a deterministic probe sample retrieved from CircaDB's CSV export
(with fetch_circadb_assay.py, into raw/circadb_check_assay<N>/) against the
retained source file, and records which relation holds:

  identity      CircaDB value == source value
  exp2          CircaDB value == 2 ** source value (source on log2)
  pair_mean     CircaDB value at a time == mean of the source replicates at that time

The check establishes source identity (that CircaDB's assay is the deposited
series) and documents CircaDB's display transformations. It does not feed any
analysed value. Writes metadata/<STEM>_circadb_display_check.json.

  python -I -X utf8 compare_circadb_display.py sample   # write the probe samples
  python -I -X utf8 compare_circadb_display.py compare  # compare after retrieval
"""

from __future__ import annotations

import csv
import gzip
import json
import math
import statistics
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
DATASETS = ROOT / "geo_replication" / "datasets"
CLOCK = {"Per1", "Per2", "Per3", "Cry1", "Cry2", "Arntl", "Clock", "Npas2", "Nr1d1", "Nr1d2", "Dbp", "Tef",
         "Bhlhe40", "Bhlhe41", "Ciart", "Prok2", "Avp", "Vip", "Fabp7", "Hspa1a"}
CHECKS = {
    "GSE54650": {"dir": "GSE54652_mmus_hypo_circadian", "assay": 7, "tissue": "hypothalamus"},
    "GSE70384": {"dir": "GSE70384_mmus_scn_circadian", "assay": 13, "tissue": "scn_2014"},
    "PANDA2002_SCN": {"dir": "PANDA2002_mmus_scn_circadian", "assay": 24, "tissue": "panda_SCN_gcrma"},
}


def source_series(stem: str) -> tuple[dict[str, dict[int, list[float]]], str]:
    """probe -> {CT: [source values]} on the source file's own scale."""
    base = DATASETS / CHECKS[stem]["dir"]
    out: dict[str, dict[int, list[float]]] = {}
    if stem == "PANDA2002_SCN":
        raw = (base / "raw" / "SCN_2002_U74Av1_gcrma.csv").read_bytes().decode("utf-8")
        lines = [l for l in raw.replace("\r\n", "\n").replace("\r", "\n").split("\n") if l]
        header = lines[0].split(",")
        cts = [int(name.split("_")[1][2:]) for name in header[1:]]
        for line in lines[1:]:
            fields = line.split(",")
            series: dict[int, list[float]] = {}
            for ct, value in zip(cts, fields[1:]):
                series.setdefault(ct, []).append(float(value))
            out[fields[0]] = series
        return out, "linear gcrma"
    matrix = "GSE54650_series_matrix.txt.gz" if stem == "GSE54650" else "GSE70384_series_matrix.txt.gz"
    prefix = "Hyp_" if stem == "GSE54650" else "SCN_"
    titles: list[str] = []
    header = None
    with gzip.open(base / "raw" / matrix, "rt", encoding="utf-8") as handle:
        for line in handle:
            line = line.rstrip("\n")
            if line.startswith("!Sample_title"):
                titles = [t.strip('"') for t in line.split("\t")[1:]]
            elif line.startswith('"ID_REF"'):
                header = True
            elif header and line and not line.startswith("!"):
                fields = line.split("\t")
                series = {}
                for title, value in zip(titles, fields[1:]):
                    if title.startswith(prefix):
                        series.setdefault(int(title[len(prefix) + 2:]), []).append(float(value))
                out[fields[0].strip('"')] = series
    return out, "deposited linear GC-RMA" if stem == "GSE54650" else "deposited log2 RMA"


def sample(stem: str) -> list[str]:
    """Deterministic sample: core clock/SCN genes plus every 400th labelled probe."""
    base = DATASETS / CHECKS[stem]["dir"]
    with gzip.open(base / "prepared" / f"{stem}_log_expression.tsv.gz", "rt", encoding="utf-8") as handle:
        rows = list(csv.DictReader(handle, delimiter="\t"))
    labelled = [r for r in rows if r["symbol"]]
    picked = [r["gene_id"] for r in labelled if r["symbol"] in CLOCK] + [r["gene_id"] for r in labelled[::400]]
    return list(dict.fromkeys(picked))


def compare(stem: str) -> dict:
    check = CHECKS[stem]
    base = DATASETS / check["dir"]
    source, scale = source_series(stem)
    folder = base / "raw" / f"circadb_check_assay{check['assay']}"
    with (folder / "combined.tsv").open(encoding="utf-8", newline="") as handle:
        displayed = list(csv.DictReader(handle, delimiter="\t"))
    relations = {"identity": [], "exp2": [], "pair_mean": []}
    extra_times: dict[int, int] = {}
    compared = 0
    # Same arrays under different processing: per-probe Pearson r of log2 values
    # over the shared timepoints, and the per-probe mean log2 offset.
    correlations: list[float] = []
    offsets: list[float] = []
    log_source = "log2" in scale
    for row in displayed:
        assert row["Tissue"] == check["tissue"], f"{stem}: response is not CircaDB assay {check['assay']}"
        series = source[row["Probeset_ID"]]
        times = [int(float(t)) for t in row["Time"].split(";")]
        values = [float(v) for v in row["Values"].split(";")]
        shared = [(math.log2(v), statistics.fmean(s if log_source else [math.log2(x) for x in s]))
                  for t, v in zip(times, values) if (s := series.get(t))]
        a, b = [x for x, _ in shared], [y for _, y in shared]
        if len(shared) >= 3 and statistics.pstdev(a) > 0 and statistics.pstdev(b) > 0:
            correlations.append(statistics.correlation(a, b))
        offsets.append(statistics.fmean(a) - statistics.fmean(b))
        for t, v in zip(times, values):
            if t not in series:
                extra_times[t] = extra_times.get(t, 0) + 1
                continue
            reps = series[t]
            rel = lambda a, b: abs(a - b) / max(abs(b), 1e-12)
            if len(reps) == 1:
                relations["identity"].append(rel(v, reps[0]))
                if reps[0] < 64:
                    relations["exp2"].append(rel(v, 2 ** reps[0]))
            relations["pair_mean"].append(rel(v, statistics.fmean(reps)))
        compared += 1
    summary = {k: {"n": len(v), "max_relative_difference": max(v) if v else None} for k, v in relations.items()}
    holds = [k for k, s in summary.items() if s["n"] and s["max_relative_difference"] <= 5e-4]
    report = {
        "stem": stem, "circadb_assay": check["assay"], "source_scale": scale, "probes_compared": compared,
        "relations": summary, "relation_that_holds": holds,
        "log2_profile_correlation": {"n": len(correlations), "min": min(correlations), "median": statistics.median(correlations)},
        "log2_offset_circadb_minus_source": {"median": statistics.median(offsets), "min": min(offsets), "max": max(offsets)},
        "circadb_times_absent_from_source": {str(k): v for k, v in sorted(extra_times.items())},
        "note": "CircaDB prints values rounded to about 6 significant digits; a relation holds when every compared value agrees within 5e-4 relative.",
    }
    path = base / "metadata" / f"{stem}_circadb_display_check.json"
    path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps(report))
    return report


def main() -> None:
    mode = sys.argv[1]
    for stem, check in CHECKS.items():
        if mode == "sample":
            path = DATASETS / check["dir"] / "metadata" / f"{stem}_circadb_check_probes.txt"
            probes = sample(stem)
            path.write_text("\n".join(probes) + "\n", encoding="utf-8", newline="\n")
            print(stem, len(probes), "probes ->", path.relative_to(ROOT).as_posix())
        elif mode == "compare":
            compare(stem)
        else:
            raise SystemExit("mode must be sample or compare")


if __name__ == "__main__":
    main()
