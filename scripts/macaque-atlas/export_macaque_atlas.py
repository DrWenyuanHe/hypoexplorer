"""Export the macaque single-nucleus atlas as a schema-3 browser release.

    python scripts/macaque-atlas/export_macaque_atlas.py --aggregates DIR --out DIR

build_macaque_release.py runs it with the pinned timestamp and shard size and packages
the result; run that instead to cut or reproduce a release (data/macaque-atlas/README.md).

Inputs:
- the per-animal aggregates scripts/macaque-atlas/aggregate_atlas.R writes (detected nuclei,
  log sums and nuclei for the 63 populations run_atlas_r460.R assigns nuclei to), checked
  against data/macaque-atlas/provenance.json: the population order, the feature list's
  SHA-256 and the 378 nuclei counts;
- public/datasets/macaque_snrna/meta.js (its SHA-256 pinned), whose 60 registered
  populations, labels and classes are the release's groups. The three labels the
  registered analysis leaves out (e27, e47, h46) are kept only as nuclei counts in
  metadata.extra.unregistered;
- data/nomenclature/nomenclature.tsv, whose HGNC rows give the search index its aliases:
  a feature stored under a previous symbol or an alias of one current HGNC symbol that no
  feature holds is found under that current symbol too (IFT54 finds the stored TRAF3IP1).
  The derived alias map's count and SHA-256 are pinned, not the table's bytes.

Each of the six animals is a unit, grouped Normal or Obese. Every feature is written in the
objects' order under its deposited symbol; scripts/hypomap/cell_atlas_wire.py validates and
writes the files.
"""
from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import json
from pathlib import Path
import re
import sys

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts' / 'hypomap'))
from cell_atlas_wire import write_release  # noqa: E402

ATLAS = 'macaque-atlas'
COHORT = 'Lei et al. 2024 macaque hypothalamus snRNA-seq (CNP0003785)'
LEVEL = 'registered'
MIN_CELLS = 15
FEATURE_SPACE = 'gene symbols as deposited in the per-animal objects (mostly HGNC-style human-ortholog symbols)'
# trackCategoryOrder of the macaque_snrna registration in src/data/datasets.ts.
CLASS_ORDER = ['Glutamatergic', 'GABAergic', 'Histaminergic', 'Oxytocin', 'Non-neuronal']
UNIT_GROUPS = ('Normal', 'Obese')
META_PATH = ROOT / 'public' / 'datasets' / 'macaque_snrna' / 'meta.js'
META_FILE = 'public/datasets/macaque_snrna/meta.js'
NOMENCLATURE_PATH = ROOT / 'data' / 'nomenclature' / 'nomenclature.tsv'
NOMENCLATURE_FILE = 'data/nomenclature/nomenclature.tsv'
# Statuses of a nomenclature.tsv row whose symbol HGNC files under another current symbol.
ALIAS_STATUSES = frozenset({'previous', 'alias'})
METRIC_CONTRACT = {
    'cell_total': "sum of the nucleus's RNA counts layer over the 16,283 features (not nCount_RNA)",
    'groups': 'the populations registered for the macaque_snrna dataset, assigned by the '
              'data/raw/scripts/run_atlas_r460.R label rules',
    'units': 'animals; the client pools them and reports Normal and Obese % detected descriptively, with no test',
}


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(16 * 1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def content_sha256(path: Path) -> str:
    """SHA-256 of a .gz file's decompressed content (gzip headers vary by writer), or of any other file's bytes."""
    if path.suffix != '.gz':
        return file_sha256(path)
    digest = hashlib.sha256()
    with gzip.open(path, 'rb') as stream:
        for chunk in iter(lambda: stream.read(16 * 1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def features_sha256(features: list[str]) -> str:
    """The feature-list SHA-256 run_atlas_r460.R records: the names joined by LF."""
    return hashlib.sha256('\n'.join(features).encode('utf-8')).hexdigest()


def aggregate_files(animal: str) -> dict[str, str]:
    return {'detected': f'{animal}.detected.tsv.gz', 'logsum': f'{animal}.logsum.tsv.gz', 'nuclei': f'{animal}.nuclei.tsv'}


def read_meta(path: Path) -> dict:
    """The registry's population list, labels and classes from meta.js (one JSONP assignment)."""
    text = path.read_text(encoding='utf-8')
    match = re.search(r'^var HX_MACAQUE_SNRNA_META = (\{.*\});\s*\Z', text, re.MULTILINE | re.DOTALL)
    if not match:
        raise ValueError(f'{path.name} does not hold the HX_MACAQUE_SNRNA_META assignment')
    return json.loads(match.group(1))


def _read_matrix(path: Path, populations: list[str], dtype) -> tuple[list[str], np.ndarray]:
    # Symbols are text: no NA parsing (a symbol such as 'T' or 'NA' must stay a symbol).
    # Log sums parse exactly (round_trip), so rounding them in the release never depends on the parser.
    frame = pd.read_csv(path, sep='\t', dtype={'gene': str}, keep_default_na=False, na_filter=False,
                        float_precision='round_trip')
    if list(frame.columns) != ['gene', *populations]:
        raise ValueError(f'{path.name}: the populations differ from provenance.json')
    values = frame[populations].to_numpy()
    if dtype is int and values.dtype.kind not in 'iu':
        raise ValueError(f'{path.name}: detected nuclei must be integers')
    return frame['gene'].tolist(), values.astype(np.int64 if dtype is int else np.float64)


def read_aggregates(directory: Path, provenance: dict) -> dict:
    """Every animal's aggregates, checked against the pinned populations, features and nuclei."""
    populations = [pop['id'] for pop in provenance['populations']]
    animals = [entry['animal'] for entry in provenance['inputs']]
    expected = {pop['id']: pop['nuclei'] for pop in provenance['populations']}
    features = None
    detected, logsum, nuclei = [], [], []
    for u, animal in enumerate(animals):
        files = aggregate_files(animal)
        genes, det = _read_matrix(directory / files['detected'], populations, int)
        genes_l, log = _read_matrix(directory / files['logsum'], populations, float)
        if genes != genes_l:
            raise ValueError(f'{animal}: the detected and log-sum files list different features')
        if features is None:
            features = genes
            if len(features) != provenance['object']['features'] or features_sha256(features) != provenance['object']['featuresSha256']:
                raise ValueError('The aggregated features differ from the pinned feature list')
        elif genes != features:
            raise ValueError(f'{animal}: the features differ from the first animal')
        table = pd.read_csv(directory / files['nuclei'], sep='\t', dtype={'population': str}, keep_default_na=False)
        if table['population'].tolist() != populations:
            raise ValueError(f'{animal}: the nuclei table lists other populations than provenance.json')
        counts = [int(n) for n in table['nuclei']]
        pinned = [expected[pop][u] for pop in populations]
        if counts != pinned:
            wrong = [pop for pop, n, p in zip(populations, counts, pinned) if n != p]
            raise ValueError(f'{animal}: nuclei differ from the pins at {", ".join(wrong)}')
        if sum(counts) != provenance['inputs'][u]['nuclei']:
            raise ValueError(f'{animal}: {sum(counts)} nuclei in populations, the object holds {provenance["inputs"][u]["nuclei"]}')
        if (det < 0).any() or (det > np.asarray(counts)).any():
            raise ValueError(f'{animal}: detected nuclei must be 0..nuclei of the population')
        if not np.isfinite(log).all() or (log < 0).any() or ((det == 0) & (log != 0)).any():
            raise ValueError(f'{animal}: log sums must be finite, >= 0 and 0 where nothing is detected')
        detected.append(det)
        logsum.append(log)
        nuclei.append(counts)
    return {'animals': animals, 'populations': populations, 'features': features,
            'detected': detected, 'logsum': logsum, 'nuclei': nuclei}


def hgnc_aliases(features: list[str], path: Path = NOMENCLATURE_PATH) -> dict[str, list[int]]:
    """Search aliases: a current HGNC symbol (lower case) to the stored feature HGNC lists under it.

    A feature counts when its nomenclature.tsv HGNC row (matched exactly, case included) is a
    previous symbol or an alias of one current symbol (not of several, as COX2 is of MT-CO2 and
    PTGS2) that no feature holds, so the current symbol never shadows a stored one.
    """
    positions = {feature: i for i, feature in enumerate(features)}
    stored = {feature.lower() for feature in features}
    aliases: dict[str, set[int]] = {}
    with path.open(encoding='utf-8', newline='') as stream:
        for row in csv.DictReader(stream, delimiter='\t', quoting=csv.QUOTE_NONE):
            if row['authority'] != 'HGNC' or row['status'] not in ALIAS_STATUSES or row['symbol'] not in positions:
                continue
            current = row['current_symbol']
            if not current or '|' in current or current.lower() in stored:
                continue
            aliases.setdefault(current.lower(), set()).add(positions[row['symbol']])
    return {key: sorted(aliases[key]) for key in sorted(aliases)}


def aliases_sha256(aliases: dict[str, list[int]]) -> str:
    """SHA-256 of the alias map as compact JSON with sorted keys: what provenance.json pins."""
    return hashlib.sha256(json.dumps(aliases, separators=(',', ':'), sort_keys=True).encode('utf-8')).hexdigest()


def population_name(population: str, label: str) -> str:
    """'POMC/TBX3' from 'e9 (POMC/TBX3)', 'Astrocyte 1' from 'Ast1 (Astrocyte 1)'."""
    match = re.fullmatch(r'(\S+) \((.+)\)', label)
    if not match or match.group(1) != population:
        raise ValueError(f'meta.js label for {population} is not "{population} (name)": {label!r}')
    return match.group(2)


def release_inputs(aggregates: dict, meta: dict, provenance: dict) -> dict:
    """The schema-3 metadata, gene rows and records of the registered populations."""
    registered = list(meta['populations'])
    known = aggregates['populations']
    missing = [pop for pop in registered if pop not in known]
    if missing or len(set(registered)) != len(registered):
        raise ValueError(f'meta.js populations are not the aggregated ones: {", ".join(missing) or "duplicates"}')
    unregistered = [pop for pop in known if pop not in registered]
    if unregistered != provenance['registry']['unregistered']:
        raise ValueError(f'Unregistered populations {unregistered} differ from provenance.json')
    columns = [known.index(pop) for pop in registered]
    others = [known.index(pop) for pop in unregistered]
    groups = []
    for pop in registered:
        parent = meta['types'].get(pop)
        if parent not in CLASS_ORDER:
            raise ValueError(f'meta.js class of {pop} is not one of {CLASS_ORDER}: {parent!r}')
        groups.append({'key': pop, 'code': pop, 'name': population_name(pop, meta['labels'][pop]), 'parent': parent})
    units = []
    for entry in provenance['inputs']:
        if entry['group'] not in UNIT_GROUPS:
            raise ValueError(f"{entry['animal']}: group must be one of {UNIT_GROUPS}")
        units.append({'id': entry['animal'], 'label': f"{entry['animal'].rsplit('_', 1)[-1]} ({entry['group']})",
                      'group': entry['group']})
    eligible = [[counts[i] for i in columns] for counts in aggregates['nuclei']]
    for u, counts in enumerate(aggregates['nuclei']):
        if sum(eligible[u]) + sum(counts[i] for i in others) != provenance['inputs'][u]['nuclei']:
            raise ValueError(f"{units[u]['id']}: registered and unregistered nuclei do not add up to the animal's")
    extra = {
        'min_cells': MIN_CELLS,
        'unregistered': {pop: [counts[known.index(pop)] for counts in aggregates['nuclei']] for pop in unregistered},
        'feature_space': FEATURE_SPACE,
        'class_order': CLASS_ORDER,
        'dataset': 'macaque_snrna',
    }
    metadata = {'atlas': ATLAS, 'cohort': COHORT, 'cell_noun': 'nuclei',
                'atlas_cells': sum(entry['nuclei'] for entry in provenance['inputs']), 'level': LEVEL,
                'units': units, 'groups': groups, 'eligible': eligible, 'extra': extra}
    detected = [det[:, columns] for det in aggregates['detected']]
    logsum = [log[:, columns] for log in aggregates['logsum']]

    def records():
        for i in range(len(aggregates['features'])):
            yield [i, [[det[i].tolist(), log[i].tolist()] for det, log in zip(detected, logsum)]]

    return {'metadata': metadata, 'genes': [[f, f, ''] for f in aggregates['features']], 'records': records()}


def export(aggregates_dir: Path, out: Path, *, provenance: dict, generated_at: str, shard_size: int,
           meta_path: Path = META_PATH, nomenclature_path: Path = NOMENCLATURE_PATH, pin_aliases: bool = False) -> dict:
    """Write the release into `out` (absent or empty) and return its manifest.

    The HGNC aliases must match provenance.json's symbolAliases pin; with `pin_aliases` their
    count and SHA-256 are written into `provenance` instead (build_macaque_release.py --pin).
    """
    meta_sha = file_sha256(meta_path)
    if meta_sha != provenance['registry']['sha256']:
        raise ValueError(f'{meta_path.name} SHA-256 {meta_sha} does not match the pin {provenance["registry"]["sha256"]}')
    aggregates = read_aggregates(aggregates_dir, provenance)
    aliases = hgnc_aliases(aggregates['features'], nomenclature_path)
    alias_pin = {'aliases': len(aliases), 'contentSha256': aliases_sha256(aliases)}
    pinned = provenance['symbolAliases']
    if pin_aliases:
        pinned.update(alias_pin)
    elif {key: pinned.get(key) for key in alias_pin} != alias_pin:
        raise ValueError(f'The {alias_pin["aliases"]} HGNC aliases {nomenclature_path.name} gives the features '
                         f'(SHA-256 {alias_pin["contentSha256"]}) differ from the symbolAliases pin in provenance.json')
    built = release_inputs(aggregates, read_meta(meta_path), provenance)
    names = [name for entry in provenance['inputs'] for name in aggregate_files(entry['animal']).values()]
    source = {
        'inputs': {entry['file']: entry['sha256'] for entry in provenance['inputs']},
        'registry': {provenance['registry']['file']: meta_sha},
        'aggregates_content': {name: content_sha256(aggregates_dir / name) for name in names},
        # The derived alias map's SHA-256 (aliases_sha256), not the table's bytes.
        'aliases_content': {pinned['file']: alias_pin['contentSha256']},
    }
    return write_release(out, metadata=built['metadata'], genes=built['genes'], records=built['records'],
                         shard_size=shard_size, generated_at=generated_at, metric_contract=METRIC_CONTRACT,
                         source_sha256=source, aliases=aliases)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--aggregates', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    provenance = json.loads((ROOT / 'data' / 'macaque-atlas' / 'provenance.json').read_text(encoding='utf-8'))
    release = provenance['release']
    manifest = export(args.aggregates, args.out, provenance=provenance, generated_at=release['generatedAt'],
                      shard_size=release['shardSize'])
    print(f"wrote {manifest['gene_count']} genes in {len(manifest['files']) - 2} shards to {args.out}")


if __name__ == '__main__':
    main()
