"""Write src/search/hypomap/c25Children.json: the C66 clusters inside each HypoMap C25 cell type.

    python scripts/hypomap/c25_children.py [--atlas <mouse h5ad>] [--out <json>] [--check]

The pinned mouse release (schema 2) names its cell types only by HypoMap's generic C25
labels ("C25-5: GLU-5"). HypoMap's finer C66 level names the populations inside each one
("C66-19: Pomc.GLU-5"), so the gene page lists those names under each type without a new
atlas tag. This script:

- checks the CELLxGENE H5AD's size and SHA-256 against data/hypomap/provenance.json
  (--atlas reads a copy kept elsewhere, still checked against the pin);
- reads only the obs categoricals C25_named and C66_named, never the expression matrix;
- maps a blank or 'NA' C25 label to 'Unannotated C25' and a blank or 'NA' C66 label to
  'Unannotated C66', as export_atlas.py does for its own levels;
- refuses a C66 label that spans two C25 labels, so no child is attributed to the wrong type;
- writes, per C25 label, its C66 children with their cell counts, most cells first, as
  UTF-8 JSON with LF line endings and sorted keys, recording the source dataset version and
  SHA-256, the licence and the attribution.

The file sits in src/ because check:split forbids src importing data/**.
--check compares a fresh result with the committed file and exits 1 if they differ.
Runbook: data/hypomap/README.md.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
import re
import sys

import h5py
import numpy as np

from export_atlas import NO_C25, _obs_column, cluster_order, digest, write_text

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'data' / 'hypomap'
OUT = ROOT / 'src' / 'search' / 'hypomap' / 'c25Children.json'
NO_C66 = 'Unannotated C66'
LICENCE = 'CC BY 4.0'
ATTRIBUTION = (
    'Steuernagel L, Lam BYH, Klemm P, et al. HypoMap, a unified single-cell gene expression atlas of the '
    'murine hypothalamus. Nat Metab. 2022;4(10):1402-1419 (doi:10.1038/s42255-022-00657-y). Atlas from '
    'CELLxGENE Discover (dataset dbb4e1ed-d820-4e83-981f-88ef7eb55a35). Cells counted per C25_named and '
    'C66_named label by HypoExplorer.'
)


def verify_atlas(path: Path, pin: dict) -> Path:
    """The H5AD at `path`, refused unless its size and SHA-256 match the pin."""
    if not path.is_file():
        raise SystemExit(f'atlas: {path} is missing; see data/hypomap/README.md for where it comes from')
    size = path.stat().st_size
    if size != pin['bytes']:
        raise SystemExit(f'atlas: {path.name} is {size:,} bytes, expected {pin["bytes"]:,}')
    actual = digest(path)
    if actual != pin['sha256']:
        raise SystemExit(f'atlas: {path.name} SHA-256 {actual} does not match the pin {pin["sha256"]}')
    return path


def _label(values: np.ndarray, blank: str) -> np.ndarray:
    values = values.copy()
    values[np.isin(values, ['', 'NA'])] = blank
    return values


def children(c25: np.ndarray, c66: np.ndarray) -> dict[str, list[list]]:
    """Per C25 label, its C66 labels and their cells, most cells first (cluster order on ties)."""
    if len(c25) != len(c66):
        raise ValueError('C25_named and C66_named differ in length')
    c25, c66 = _label(c25, NO_C25), _label(c66, NO_C66)
    pairs = Counter(zip(c25.tolist(), c66.tolist()))
    parents: dict[str, set[str]] = defaultdict(set)
    for parent, child in pairs:
        parents[child].add(parent)
    for child, found in sorted(parents.items()):
        # The unannotated bucket names no cluster, so it may sit under several types.
        if child != NO_C66 and len(found) != 1:
            raise ValueError(f'{child}: expected one C25 label, found {sorted(found)}')
    result: dict[str, list[list]] = defaultdict(list)
    for (parent, child), cells in pairs.items():
        result[parent].append([child, cells])
    return {
        parent: sorted(entries, key=lambda entry: (-entry[1], cluster_order(entry[0])))
        for parent, entries in result.items()
    }


def document(c25_children: dict[str, list[list]], pin: dict) -> dict:
    return {
        'attribution': ATTRIBUTION,
        'c25': c25_children,
        'licence': LICENCE,
        'source': {'datasetVersion': pin['datasetVersion'], 'sha256': pin['sha256']},
    }


# A [label, cells] pair as json.dumps(indent=2) spreads it over four lines.
_PAIR = re.compile(r'\[\n\s+("(?:[^"\\]|\\.)*"),\n\s+(\d+)\n\s+\]')


def render(value: dict) -> str:
    """Sorted keys, two-space indent, one [label, cells] pair per line, LF and a final newline."""
    return _PAIR.sub(r'[\1, \2]', json.dumps(value, indent=2, sort_keys=True, ensure_ascii=False)) + '\n'


def from_atlas(path: Path, pin: dict) -> dict:
    """The verified H5AD's C25 → C66 document; its cell total must equal the pinned cells when the pin names them."""
    verify_atlas(path, pin)
    with h5py.File(path, 'r') as f:
        obs = f['obs']
        c25, c66 = _obs_column(obs, 'C25_named'), _obs_column(obs, 'C66_named')
    if 'cells' in pin and len(c25) != pin['cells']:
        raise SystemExit(f'atlas: {len(c25):,} cells, expected {pin["cells"]:,}')
    return document(children(c25, c66), pin)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--atlas', type=Path, help='An existing copy of the pinned H5AD (still verified against the pin)')
    parser.add_argument('--out', type=Path, default=OUT)
    parser.add_argument('--check', action='store_true', help='Compare with --out instead of writing it')
    args = parser.parse_args()
    pin = json.loads((DATA / 'provenance.json').read_text(encoding='utf-8'))['atlas']
    text = render(from_atlas(args.atlas or DATA / pin['file'], pin))
    if args.check:
        current = args.out.read_bytes().decode('utf-8') if args.out.is_file() else None
        if current != text:
            print(f'{args.out} is stale; rerun python scripts/hypomap/c25_children.py', file=sys.stderr)
            sys.exit(1)
        print(f'{args.out.name} matches the pinned atlas')
        return
    write_text(args.out, text)
    print(f'wrote {args.out}')


if __name__ == '__main__':
    main()
