"""Retrieve one CircaDB assay's per-probe time series through its CSV export.

CircaDB (http://circadb.hogeneschlab.org) has no bulk download for assays whose
source arrays were never deposited. Its query form returns a CSV when
``number_entries`` > 0, capped at 1000 rows and ranked by p-value, and ignores
paging. This script therefore asks for explicit probe-ID batches
(``match_mode=any``) drawn from the platform annotation, one assay at a time,
and keeps every response verbatim.

The server is a single-threaded WEBrick process: a 1000-row export crashed it
on 2026-11-20. Batches stay small, requests are serial and spaced, and failures
back off. Re-running resumes from the receipts already written.

Outputs (all under --out):
  responses/batch_<NNNN>.csv     verbatim response bytes
  receipts.jsonl                 one line per request: URL, UTC time, status,
                                 byte count, SHA-256, requested and returned IDs
  combined.tsv                   one row per returned probe (assembled at the end)

Usage:
  python -I fetch_circadb_assay.py --assay 21 --probes probes.txt --out DIR
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

BASE = "http://circadb.hogeneschlab.org/"
USER_AGENT = "hypoexplorer-intake/1.0 (research data retrieval)"
HEADER = ["Probeset_ID", "Symbol", "Time", "Values", "JTKP", "JTKQ", "JTKperiod", "JTKphase", "Tissue"]


def query_url(assay: int, probes: list[str], limit: int) -> str:
    params = [
        ("query_string", "\n".join(probes)),
        ("match_mode", "any"),
        ("filter", "jtk_p_value"),
        ("filter_value", "1"),
        ("phase_range", "0-40"),
        ("output_mode", "normal"),
        ("number_entries", str(limit)),
        ("assays[]", str(assay)),
    ]
    return BASE + "?" + urllib.parse.urlencode(params)


def fetch(url: str, attempts: int = 5) -> tuple[int, bytes]:
    delay = 30.0
    for attempt in range(1, attempts + 1):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=180) as response:
                return response.status, response.read()
        except urllib.error.HTTPError as error:
            # A client error (e.g. 414 URI too long) will not change on retry.
            if 400 <= error.code < 500:
                raise
            if attempt == attempts:
                raise
            print(f"  request failed ({error}); waiting {delay:.0f}s", flush=True)
            time.sleep(delay)
            delay *= 2
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            if attempt == attempts:
                raise
            print(f"  request failed ({error}); waiting {delay:.0f}s", flush=True)
            time.sleep(delay)
            delay *= 2
    raise AssertionError("unreachable")


def parse(body: bytes) -> list[dict[str, str]]:
    """CircaDB writes symbol lists with unescaped commas ("GPR72, GPR83, ..."),
    so rows are split from both ends: the probe ID is the first field, the last
    seven are fixed, and whatever lies between is the symbol text."""
    lines = body.decode("utf-8").splitlines()
    if not lines or lines[0].split(",") != HEADER:
        raise ValueError(f"unexpected CSV header: {lines[:1]}")
    rows = []
    for line in lines[1:]:
        if not line:
            continue
        fields = line.split(",")
        if len(fields) < len(HEADER):
            raise ValueError(f"short CircaDB row: {line[:80]}")
        rows.append(dict(zip(HEADER, [fields[0], ",".join(fields[1:-7]), *fields[-7:]])))
    return rows


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--assay", type=int, required=True)
    parser.add_argument("--probes", type=Path, required=True, help="one probe ID per line")
    parser.add_argument("--out", type=Path, required=True)
    # WEBrick rejects request lines over ~2 KB (HTTP 414); 60 IDs stay under it.
    parser.add_argument("--batch", type=int, default=60)
    parser.add_argument("--pause", type=float, default=4.0, help="seconds between requests")
    parser.add_argument("--max-batches", type=int, default=0, help="stop after N new batches (testing)")
    args = parser.parse_args()

    probes = [p.strip() for p in args.probes.read_text(encoding="utf-8").splitlines() if p.strip()]
    if len(set(probes)) != len(probes):
        raise SystemExit("probe list has duplicates")
    responses = args.out / "responses"
    responses.mkdir(parents=True, exist_ok=True)
    receipts_path = args.out / "receipts.jsonl"
    done: dict[int, dict] = {}
    if receipts_path.exists():
        for line in receipts_path.read_text(encoding="utf-8").splitlines():
            record = json.loads(line)
            if record.get("ok"):
                done[record["batch"]] = record

    batches = [probes[i:i + args.batch] for i in range(0, len(probes), args.batch)]
    # A resumed run may reuse a receipt only for the identical request: same
    # assay and exactly the same probe batch. Anything else is a different
    # retrieval and must start in a fresh --out directory.
    assay_param = urllib.parse.urlencode([("assays[]", str(args.assay))])
    for index, record in done.items():
        if index >= len(batches) or record["requested"] != batches[index] or not record["url"].endswith(assay_param):
            raise SystemExit(f"receipt for batch {index} does not match this assay/probe batching; use a fresh --out")
    new = 0
    for index, batch in enumerate(batches):
        if index in done:
            continue
        if args.max_batches and new >= args.max_batches:
            break
        url = query_url(args.assay, batch, limit=min(1000, 2 * len(batch)))
        started = datetime.now(timezone.utc).isoformat()
        status, body = fetch(url)
        rows = parse(body)
        returned = [r["Probeset_ID"] for r in rows]
        path = responses / f"batch_{index:04d}.csv"
        path.write_bytes(body)
        record = {
            "batch": index, "ok": True, "url": url, "requested_utc": started, "http_status": status,
            "bytes": len(body), "sha256": hashlib.sha256(body).hexdigest(), "file": path.name,
            "requested": batch, "returned": returned,
            "missing": sorted(set(batch) - set(returned)), "unrequested": sorted(set(returned) - set(batch)),
        }
        with receipts_path.open("a", encoding="utf-8", newline="\n") as handle:
            handle.write(json.dumps(record, sort_keys=True) + "\n")
        new += 1
        print(f"batch {index + 1}/{len(batches)}: {len(returned)} rows, {len(record['missing'])} missing", flush=True)
        time.sleep(args.pause)

    # Assemble every successful batch, keeping only requested probes, exactly once.
    records = {}
    for line in receipts_path.read_text(encoding="utf-8").splitlines():
        record = json.loads(line)
        if record.get("ok"):
            records[record["batch"]] = record
    combined: dict[str, dict[str, str]] = {}
    for index in sorted(records):
        requested = set(records[index]["requested"])
        for row in parse((responses / records[index]["file"]).read_bytes()):
            pid = row["Probeset_ID"]
            if pid not in requested:
                continue
            if pid in combined and combined[pid] != row:
                raise SystemExit(f"conflicting rows for {pid}")
            combined[pid] = row
    with (args.out / "combined.tsv").open("w", encoding="utf-8", newline="\n") as handle:
        writer = csv.writer(handle, delimiter="\t", lineterminator="\n")
        writer.writerow(HEADER)
        for pid in probes:
            if pid in combined:
                writer.writerow([combined[pid][k] for k in HEADER])
    complete = len(records) == len(batches)
    print(f"{len(combined)}/{len(probes)} probes returned; {len(records)}/{len(batches)} batches complete={complete}")


if __name__ == "__main__":
    main()
