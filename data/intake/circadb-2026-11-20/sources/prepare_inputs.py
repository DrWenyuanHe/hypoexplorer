"""Prepare the CircaDB hypothalamic time courses for the shared limma producer.

Run from the repository root with ``python -I -X utf8``. For each study this
reads only retained source files under its ``geo_replication/datasets/<dir>``
and writes, inside the same directory:

  prepared/<STEM>_log_expression.tsv.gz   gene_id, symbol, entrez, one log2 column per sample
  metadata/<STEM>_samplesheet.tsv         sample, group, biological_unit, ct, ct_mod24, source_column, included
  metadata/<STEM>_source_files.tsv        path, role, bytes, sha256 of every source read
  metadata/<STEM>_preparation_qc.json     counts, value ranges and the rules applied

Rules shared by every study:
  * Every source probe is kept as a fit row; none are dropped or imputed.
  * A probe is labelled only when the platform annotation gives exactly one
    gene symbol and exactly one Entrez Gene ID; otherwise symbol/entrez are
    empty and the row stays unlabelled (fit, then hidden from publication).
  * Values are put on the log2 scale exactly once. A source already on log2
    (GSE70384 RMA) is copied unchanged; linear sources are log2-transformed.
    A non-positive linear value stops the preparation.
  * Group is circadian phase in constant darkness: subjective day when
    CT mod 24 is in [0, 12), subjective night when it is in [12, 24).
"""

from __future__ import annotations

import csv
import gzip
import hashlib
import io
import json
import math
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
DATASETS = ROOT / "geo_replication" / "datasets"


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def rel(path: Path) -> str:
    return path.relative_to(ROOT).as_posix()


def read_annot(path: Path) -> dict[str, tuple[str, str]]:
    """Probe -> (symbol, entrez) from a GEO .annot.gz, admitting single pairs only."""
    out: dict[str, tuple[str, str]] = {}
    with gzip.open(path, "rt", encoding="utf-8") as handle:
        inside = False
        header: list[str] | None = None
        for line in handle:
            line = line.rstrip("\n")
            if line.startswith("!platform_table_begin"):
                inside = True
                continue
            if line.startswith("!platform_table_end"):
                break
            if not inside:
                continue
            fields = line.split("\t")
            if header is None:
                header = fields
                i_sym, i_id = header.index("Gene symbol"), header.index("Gene ID")
                continue
            symbol, entrez = fields[i_sym].strip(), fields[i_id].strip()
            single = symbol and entrez and "///" not in symbol and "///" not in entrez and entrez.isdigit()
            if fields[0] in out:
                raise SystemExit(f"{path.name}: duplicate probe {fields[0]}")
            out[fields[0]] = (symbol, entrez) if single else ("", "")
    if not out:
        raise SystemExit(f"{path.name}: no platform table")
    return out


def read_series_matrix(path: Path) -> tuple[list[str], list[str], dict[str, list[str]]]:
    titles: list[str] = []
    header: list[str] | None = None
    data: dict[str, list[str]] = {}
    with gzip.open(path, "rt", encoding="utf-8") as handle:
        for line in handle:
            line = line.rstrip("\n")
            if line.startswith("!Sample_title"):
                titles = [t.strip('"') for t in line.split("\t")[1:]]
            elif line.startswith('"ID_REF"'):
                header = [h.strip('"') for h in line.split("\t")]
            elif header is not None and line and not line.startswith("!"):
                fields = line.split("\t")
                probe = fields[0].strip('"')
                if probe in data:
                    raise SystemExit(f"{path.name}: duplicate probe {probe}")
                data[probe] = fields[1:]
    if header is None or len(titles) != len(header) - 1:
        raise SystemExit(f"{path.name}: sample titles do not match the data columns")
    return titles, header[1:], data


def phase(ct: int) -> str:
    return "day" if ct % 24 < 12 else "night"


def write_outputs(study: dict, samples: list[dict], probes: list[str], values: dict[str, list[float]],
                  annot: dict[str, tuple[str, str]], sources: list[tuple[Path, str, str]], notes: list[str]) -> None:
    base = DATASETS / study["dir"]
    stem = study["stem"]
    (base / "prepared").mkdir(exist_ok=True)
    (base / "metadata").mkdir(exist_ok=True)
    names = [s["sample"] for s in samples]
    if len(set(names)) != len(names):
        raise SystemExit(f"{stem}: duplicate sample names")

    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer, delimiter="\t", lineterminator="\n")
    writer.writerow(["gene_id", "symbol", "entrez", *names])
    labelled = 0
    finite = []
    for probe in probes:
        symbol, entrez = annot.get(probe, ("", ""))
        labelled += bool(symbol)
        row = values[probe]
        if len(row) != len(names) or not all(math.isfinite(v) for v in row):
            raise SystemExit(f"{stem}: non-finite or ragged values for {probe}")
        finite.extend(row)
        writer.writerow([probe, symbol, entrez, *(repr(v) for v in row)])
    matrix_path = base / "prepared" / f"{stem}_log_expression.tsv.gz"
    # mtime=0 keeps the gzip bytes reproducible.
    with open(matrix_path, "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", mtime=0, filename="") as gz:
        gz.write(buffer.getvalue().encode("utf-8"))

    sheet_path = base / "metadata" / f"{stem}_samplesheet.tsv"
    with sheet_path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle, delimiter="\t", lineterminator="\n")
        writer.writerow(["sample", "group", "biological_unit", "ct", "ct_mod24", "source_column", "included"])
        for s in samples:
            writer.writerow([s["sample"], phase(s["ct"]), s["unit"], s["ct"], s["ct"] % 24, s["source_column"], "true"])

    inventory_path = base / "metadata" / f"{stem}_source_files.tsv"
    with inventory_path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle, delimiter="\t", lineterminator="\n")
        writer.writerow(["local_path", "role", "source_url", "bytes", "sha256"])
        for path, role, url in sources:
            writer.writerow([rel(path), role, url, path.stat().st_size, sha256(path)])

    groups = {g: sum(1 for s in samples if phase(s["ct"]) == g) for g in ("day", "night")}
    qc = {
        "stem": stem,
        "source_rows": len(probes),
        "labelled_rows": labelled,
        "unlabelled_rows": len(probes) - labelled,
        "samples": len(samples),
        "group_counts": groups,
        "timepoints_ct": sorted({s["ct"] for s in samples}),
        "log2_min": min(finite),
        "log2_max": max(finite),
        "transform": study["transform"],
        "symbol_rule": "single platform-annotation symbol paired with a single Entrez Gene ID; otherwise unlabelled",
        "group_rule": "subjective day if CT mod 24 in [0,12), subjective night if in [12,24)",
        "notes": notes,
        "outputs": {rel(p): sha256(p) for p in (matrix_path, sheet_path, inventory_path)},
    }
    qc_path = base / "metadata" / f"{stem}_preparation_qc.json"
    qc_path.write_text(json.dumps(qc, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"{stem}: {len(probes)} rows ({labelled} labelled), {len(samples)} samples {groups}, "
          f"log2 range {min(finite):.3f}..{max(finite):.3f}")


def geo_study(study: dict, title_prefix: str, matrix_name: str, already_log2: bool) -> None:
    base = DATASETS / study["dir"]
    matrix = base / "raw" / matrix_name
    annot_path = base / "metadata" / "GPL6246.annot.gz"
    titles, gsms, data = read_series_matrix(matrix)
    annot = read_annot(annot_path)
    picks = [(i, t) for i, t in enumerate(titles) if t.startswith(title_prefix)]
    if len(picks) != 24:
        raise SystemExit(f"{study['stem']}: expected 24 {title_prefix} samples, found {len(picks)}")
    samples = []
    for i, title in picks:
        m = re.fullmatch(re.escape(title_prefix) + r"CT(\d+)", title)
        if not m:
            raise SystemExit(f"unexpected title {title}")
        ct = int(m.group(1))
        samples.append({"sample": f"CT{ct}", "ct": ct, "column": i, "source_column": f"{gsms[i]} {title}",
                        "unit": f"{gsms[i]}: RNA pooled from three mice"})
    samples.sort(key=lambda s: s["ct"])
    cts = [s["ct"] for s in samples]
    if cts != list(range(18, 66, 2)):
        raise SystemExit(f"{study['stem']}: unexpected CT lattice {cts}")
    probes = list(data)
    values = {}
    for probe in probes:
        row = []
        for s in samples:
            v = float(data[probe][s["column"]])
            if not already_log2 and v <= 0:
                raise SystemExit(f"{study['stem']}: non-positive linear value {probe}/{s['sample']}")
            row.append(v if already_log2 else math.log2(v))
        values[probe] = row
    missing_annot = sum(1 for p in probes if p not in annot)
    notes = [f"{missing_annot} matrix probes are absent from the platform annotation and stay unlabelled"]
    write_outputs(study, samples, probes, values, annot,
                  [(matrix, "GEO series matrix (deposited normalized values)", study["matrix_url"]),
                   (annot_path, "GEO platform annotation", GPL_URLS["GPL6246"])], notes)


def panda() -> None:
    study = STUDIES["PANDA2002"]
    base = DATASETS / study["dir"]
    source = base / "raw" / "SCN_2002_U74Av1_gcrma.csv"
    mas4 = base / "raw" / "SCN_2002_U74Av1_MAS4.csv"
    annot_path = base / "metadata" / "GPL32.annot.gz"
    annot = read_annot(annot_path)
    raw = source.read_bytes().decode("utf-8")
    # The CircaDB file uses classic Mac CR line endings.
    lines = [line for line in raw.replace("\r\n", "\n").replace("\r", "\n").split("\n") if line]
    header = lines[0].split(",")
    # Whether rep1 and rep2 are independent biological pools or technical
    # repeats cannot be established from the release or primary text, so the
    # unit is the timepoint: the two arrays are averaged on the log2 scale and
    # never counted as separate observations.
    by_ct: dict[int, dict[int, int]] = {}
    for i, name in enumerate(header[1:]):
        m = re.fullmatch(r"scn_ct(\d+)_rep([12])\.cel", name)
        if not m:
            raise SystemExit(f"unexpected Panda column {name}")
        ct, rep = int(m.group(1)), int(m.group(2))
        if rep in by_ct.setdefault(ct, {}):
            raise SystemExit(f"duplicate Panda column {name}")
        by_ct[ct][rep] = i
    if any(set(reps) != {1, 2} for reps in by_ct.values()):
        raise SystemExit("every Panda timepoint must have exactly rep1 and rep2")
    samples = [{"sample": f"CT{ct}", "ct": ct, "columns": (by_ct[ct][1], by_ct[ct][2]),
                "source_column": f"{header[1 + by_ct[ct][1]]}+{header[1 + by_ct[ct][2]]}",
                "unit": f"CT{ct}: mean of the two replicate-labelled arrays (rep1, rep2)"} for ct in sorted(by_ct)]
    probes, values = [], {}
    for line in lines[1:]:
        fields = line.split(",")
        if len(fields) != len(header):
            raise SystemExit(f"ragged Panda row {fields[0]}")
        row = []
        for s in samples:
            pair = [float(fields[1 + c]) for c in s["columns"]]
            if min(pair) <= 0:
                raise SystemExit(f"non-positive Panda value {fields[0]}/{s['sample']}")
            row.append((math.log2(pair[0]) + math.log2(pair[1])) / 2)
        if fields[0] in values:
            raise SystemExit(f"duplicate Panda probe {fields[0]}")
        probes.append(fields[0])
        values[fields[0]] = row
    cts = [s["ct"] for s in samples]
    notes = [
        f"Timepoints present: {cts}. CT46 is absent from the CircaDB download; CircaDB's web display shows a CT46 value "
        "that is not in this file, so no CT46 sample is used.",
        "The MAS4 release of the same arrays contains negative signals and is retained only as a source record.",
        "Each timepoint is one unit: the mean of log2(rep1) and log2(rep2). Replicate independence is unresolved, so "
        "the two arrays are never counted as separate observations. CircaDB's display instead averages the linear values.",
    ]
    write_outputs(study, samples, probes, values, annot,
                  [(source, "CircaDB gcrma release (linear scale)", CIRCADB_FILES + "SCN_2002_U74Av1_gcrma.csv"),
                   (mas4, "CircaDB MAS4 release (not analysed)", CIRCADB_FILES + "SCN_2002_U74Av1_MAS4.csv"),
                   (annot_path, "GEO platform annotation", GPL_URLS["GPL32"])], notes)


def gnf1m() -> None:
    study = STUDIES["GNF1M"]
    base = DATASETS / study["dir"]
    combined = base / "raw" / "circadb_assay21" / "combined.tsv"
    receipts = base / "raw" / "circadb_assay21" / "receipts.jsonl"
    annot_path = base / "metadata" / "GPL1073.annot.gz"
    annot = read_annot(annot_path)
    with combined.open(encoding="utf-8", newline="") as handle:
        rows = list(csv.DictReader(handle, delimiter="\t"))
    times = None
    probes, values = [], {}
    for row in rows:
        t = [int(float(x)) for x in row["Time"].split(";")]
        if times is None:
            times = t
        elif t != times:
            raise SystemExit(f"inconsistent time axis for {row['Probeset_ID']}")
        raw = [float(x) for x in row["Values"].split(";")]
        if len(raw) != len(t) or any(v <= 0 for v in raw):
            raise SystemExit(f"invalid CircaDB values for {row['Probeset_ID']}")
        probes.append(row["Probeset_ID"])
        values[row["Probeset_ID"]] = [math.log2(v) for v in raw]
    if times != list(range(18, 66, 4)):
        raise SystemExit(f"unexpected GNF time axis {times}")
    samples = [{"sample": f"CT{ct}", "ct": ct, "column": i, "source_column": f"CircaDB assay 21 time {ct}",
                "unit": f"CircaDB assay 21 value at CT{ct} (wild-type SCN, about ten mice per timepoint per GSE3751)"}
               for i, ct in enumerate(times)]
    requested = sum(1 for _ in (base / "metadata" / "GPL1073_gene_probe_ids.txt").open(encoding="utf-8"))
    notes = [
        f"{len(probes)} of {requested} GNF1M gene probes were returned by CircaDB; AFFX hybridization controls were not requested.",
        "Values are CircaDB's displayed per-timepoint series; the underlying arrays are not deposited, so normalization "
        "and per-array values cannot be checked against a primary source.",
    ]
    write_outputs(study, samples, probes, values, annot,
                  [(combined, "CircaDB assay 21 export, assembled from the retained responses", "http://circadb.hogeneschlab.org/ (assay 21 CSV export)"),
                   (receipts, "CircaDB retrieval receipts (URL, time, SHA-256 per response)", "http://circadb.hogeneschlab.org/"),
                   (annot_path, "GEO platform annotation", GPL_URLS["GPL1073"])], notes)


GEO_FTP = "https://ftp.ncbi.nlm.nih.gov/geo"
CIRCADB_FILES = "http://circadb.hogeneschlab.org/files/"
GPL_URLS = {
    "GPL6246": GEO_FTP + "/platforms/GPL6nnn/GPL6246/annot/GPL6246.annot.gz",
    "GPL32": GEO_FTP + "/platforms/GPLnnn/GPL32/annot/GPL32.annot.gz",
    "GPL1073": GEO_FTP + "/platforms/GPL1nnn/GPL1073/annot/GPL1073.annot.gz",
}
STUDIES = {
    "GSE54650": {"dir": "GSE54652_mmus_hypo_circadian", "stem": "GSE54650", "transform": "log2(deposited linear GC-RMA)",
                 "matrix_url": GEO_FTP + "/series/GSE54nnn/GSE54650/matrix/GSE54650_series_matrix.txt.gz"},
    "GSE70384": {"dir": "GSE70384_mmus_scn_circadian", "stem": "GSE70384", "transform": "none (deposited log2 RMA)",
                 "matrix_url": GEO_FTP + "/series/GSE70nnn/GSE70384/matrix/GSE70384_series_matrix.txt.gz"},
    "PANDA2002": {"dir": "PANDA2002_mmus_scn_circadian", "stem": "PANDA2002_SCN", "transform": "mean of log2(rep1), log2(rep2) of CircaDB linear gcrma"},
    "GNF1M": {"dir": "GNF1M_mmus_scn_circadian", "stem": "GNF1M_SCN", "transform": "log2(CircaDB displayed value)"},
}


def main() -> None:
    wanted = sys.argv[1:] or list(STUDIES)
    for key in wanted:
        if key == "GSE54650":
            geo_study(STUDIES[key], "Hyp_", "GSE54650_series_matrix.txt.gz", already_log2=False)
        elif key == "GSE70384":
            geo_study(STUDIES[key], "SCN_", "GSE70384_series_matrix.txt.gz", already_log2=True)
        elif key == "PANDA2002":
            panda()
        elif key == "GNF1M":
            gnf1m()
        else:
            raise SystemExit(f"unknown study {key}")


if __name__ == "__main__":
    main()
