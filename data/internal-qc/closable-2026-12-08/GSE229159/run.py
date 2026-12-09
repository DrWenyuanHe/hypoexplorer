"""Replay the registered GSE229159 producer on the pinned runtime, apply the PLAN.md gate, then run the sensitivity fit.

Usage (from the repository root):  python data/internal-qc/closable-2026-12-08/GSE229159/run.py
"""
import csv
import hashlib
import json
import os
import shutil
import subprocess
from pathlib import Path

H = Path(__file__).resolve().parent
ROOT = H.parents[3]
STUDY = "GSE229159_rnor_rph_noise_stress"
REG = ROOT / "geo_replication" / "datasets" / STUDY / "processed" / "GSE229159_DE.tsv"
RUNTIME = Path(os.environ.get("HYPO_PINNED_RUNTIME", "C:/Github Projects/MONKEYBRAIN/.tmp/oxt-avp-intake/runtime"))
RSCRIPT = RUNTIME / "R-4.6.0" / "bin" / "Rscript.exe"
NUMERIC = ["logFC", "stat", "pvalue", "padj"]
EXACT = ["id", "symbol", "method", "direction"]


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write_profile():
    lib = (RUNTIME / "library").as_posix()
    (H / "profile.R").write_text(
        "# Pinned producer closure (PLAN.md, amendment 1). Loaded via R_PROFILE_USER.\n"
        f'.libPaths("{lib}")\n'
        'stopifnot(as.character(getRversion()) == "4.6.0",\n'
        f'          normalizePath(.libPaths()[1]) == normalizePath("{lib}"))\n'
        'for (category in c("LC_COLLATE", "LC_CTYPE", "LC_MONETARY", "LC_TIME")) {\n'
        '  stopifnot(nzchar(Sys.setlocale(category, "English_Canada.utf8")))\n'
        "}\n"
        'Sys.setenv(TZ = "America/Toronto")\n'
        'setHook(packageEvent("edgeR", "onLoad"), function(...) stopifnot(as.character(packageVersion("edgeR")) == "4.10.1"))\n'
        'setHook(packageEvent("limma", "onLoad"), function(...) stopifnot(as.character(packageVersion("limma")) == "3.68.4"))\n',
        encoding="utf-8", newline="\n")


def run_r(name, args, out_root=None):
    temp = H / "r-tmp"
    temp.mkdir(exist_ok=True)
    env = {**os.environ, "R_PROFILE_USER": str(H / "profile.R"), "R_LIBS_USER": str(RUNTIME / "library"),
           "R_LIBS": "", "HYPO_SKIP_FGSEA": "1", "TMPDIR": str(temp), "TEMP": str(temp), "TMP": str(temp)}
    if out_root:
        env["HYPO_OUT_ROOT"] = str(out_root)
    with (H / f"{name}.log").open("wb") as log:
        subprocess.run([str(RSCRIPT), "--no-restore", "--no-save", *map(str, args)],
                       cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT, check=True)
    shutil.rmtree(temp, ignore_errors=True)


def rows(path):
    with path.open(newline="") as handle:
        return list(csv.DictReader(handle, delimiter="\t"))


def gate(replay):
    a, b = rows(REG), rows(replay)
    result = {"registered_sha256": sha(REG), "replay_sha256": sha(replay),
              "identical_bytes": REG.read_bytes() == replay.read_bytes(),
              "registered_rows": len(a), "replay_rows": len(b),
              "tolerance": "absolute 1e-6 + relative 1e-6 per numeric field"}
    same_shape = len(a) == len(b) and all(r[k] == s[k] for r, s in zip(a, b) for k in EXACT)
    result["identical_rows_symbols_order_and_labels"] = same_shape
    worst, over = {}, 0
    for k in NUMERIC:
        diffs = [abs(float(r[k]) - float(s[k])) for r, s in zip(a, b)]
        worst[k] = max(diffs)
        over += sum(d > 1e-6 + 1e-6 * abs(float(r[k])) for d, r in zip(diffs, a))
    result["max_abs_difference"] = worst
    result["fields_beyond_tolerance"] = over
    calls = lambda t: {r["symbol"] for r in t if float(r["padj"]) < 0.05}
    result["registered_fdr05_calls"] = len(calls(a))
    result["identical_fdr05_calls"] = calls(a) == calls(b)
    result["passed"] = same_shape and over == 0 and result["identical_fdr05_calls"]
    (H / "gate.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps(result))
    if not result["passed"]:
        raise SystemExit("Replay gate failed; sensitivity not run (PLAN.md, amendment 2).")


def sensitivity():
    # sensitivity.R checks identical(readLines(registered), readLines(<evidence>/replay/...)).
    # After the tolerance gate, stage the registered table there, as PLAN.md amendment 2 states.
    fit = H / "fit"
    staged = fit / "replay" / STUDY / "processed"
    staged.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(REG, staged / REG.name)
    for name in ("crosswalk.tsv", "baseMean_check.tsv"):
        shutil.copyfile(H / name, fit / name)
    run_r("sensitivity", [H / "sensitivity.R", fit])


if __name__ == "__main__":
    write_profile()
    run_r("replay", [ROOT / "scripts/regen-r460/run_dataset_r460.R", "GSE229159"], out_root=H / "replay")
    gate(H / "replay" / STUDY / "processed" / REG.name)
    sensitivity()
