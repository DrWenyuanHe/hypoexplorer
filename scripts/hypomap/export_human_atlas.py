"""Aggregate the human HYPOMAP snRNA-seq atlas into a schema-3 cell-type release.

Reads the CELLxGENE H5AD of Tadross et al. 2025 (Nature; 433,369 nuclei from 11 donors,
121,405 of them from Siletti et al. 2023) and writes, through cell_atlas_wire.write_release,
the release src/search/hypomapHuman/atlas.ts reads: for every feature, per donor and per
C4 cluster, the detected nuclei and the sum of ln(1 + 10,000 x count / nucleus total) over
them. Inputs and pins: data/hypomap/human/provenance.json; runbook data/hypomap/human/README.md;
the release builder is build_human_release.py.

Metric contract (the mouse HypoMap one): a nucleus is detected when its raw/X count is at
least 1; its total is the sum of its raw/X counts over every feature (not nCount_RNA, which
the authors computed before CELLxGENE filtered features and runs 0.7-16% larger).

raw/X is never loaded whole: it is streamed in row chunks, and each chunk's values are added
per (donor, C4 cluster) pair with sparse indicator products. Rows are not contiguous by
donor or Dataset, so every row is mapped to its pair. The build refuses any input whose
hierarchy, regions, donors or counts break the assumptions the client relies on.
"""
from __future__ import annotations

import argparse
import hashlib
import re
from pathlib import Path

import h5py
import numpy as np
from scipy.sparse import csr_matrix

from cell_atlas_wire import write_release

ATLAS = 'hypomap-human'
COHORT = 'Published human HYPOMAP snRNA-seq atlas (Tadross et al. 2025)'
LEVELS = ('C0', 'C1', 'C2', 'C3', 'C4')
#: Units are listed by Dataset in this order (the HYPOMAP study first), case-folded within each.
DATASETS = ('Tadross', 'Siletti')
NO_REGION = 'NA'
CHUNK_ROWS = 25_000
#: The published export; a build of any other file must pass its own expectations.
PUBLISHED = {'cells': 433_369, 'features': 36_924, 'positives': 1_150_647_101}
#: Display names of the deposited region labels, from scripts/build_visium_reference.mts (the
#: authors' abbreviation table, Tadross et al. 2025, Supplementary Table 20). Labels the table
#: does not name ('Vascular', 'Thalamus' and the deposited 'Thalamaus') read as deposited.
REGION_NAMES = {
    'POA': 'Preoptic area',
    'MPOA': 'Medial preoptic area',
    'LPOA': 'Lateral preoptic area',
    'SCN': 'Suprachiasmatic nucleus',
    'SON': 'Supraoptic nucleus',
    'PVN': 'Paraventricular nucleus',
    'Perivent': 'Periventricular hypothalamus',
    'ARC': 'Arcuate nucleus',
    'ME': 'Median eminence',
    'VMH': 'Ventromedial hypothalamus',
    'DMH': 'Dorsal medial hypothalamus',
    'LH': 'Lateral hypothalamus',
    'LTN': 'Lateral tuberal nucleus',
    'TMN': 'Tuberomammillary nucleus',
    'MAM': 'Mammillary body',
    'Fx/OT/ac': 'Fornix / Optic tract / Anterior commissure',
    'Vent': 'Ventricular hypothalamus',
}
LABEL = re.compile(r'(C(\d)-(\d+)) (\S.*)')


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(16 * 1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def _strings(values) -> np.ndarray:
    return np.array([x.decode() if isinstance(x, bytes) else str(x) for x in values], dtype=object)


def _categorical(frame, key: str) -> tuple[np.ndarray, np.ndarray]:
    """A categorical column's categories and codes; a missing value (code -1) is refused."""
    group = frame[key]
    if not isinstance(group, h5py.Group) or not {'categories', 'codes'} <= set(group.keys()):
        raise ValueError(f'{key} must be a categorical column')
    categories, codes = _strings(group['categories'][:]), group['codes'][:].astype(np.int64)
    if len(codes) and (codes.min() < 0 or codes.max() >= len(categories)):
        raise ValueError(f'{key} has a missing (-1) or out-of-range code')
    return categories, codes


def _values(frame, key: str) -> np.ndarray:
    categories, codes = _categorical(frame, key)
    return categories[codes]


def _one(values, what: str):
    found = sorted(set(values.tolist()))
    if len(found) != 1:
        raise ValueError(f'{what}: expected one value, found {found[:6]}')
    return found[0]


def _split(label: str, level: str) -> tuple[str, int, str]:
    """'C4-373 Mid-2 GABA-GLU-3 POMC PRDM12' -> ('C4-373', 373, 'Mid-2 GABA-GLU-3 POMC PRDM12')."""
    match = LABEL.fullmatch(label)
    if not match:
        raise ValueError(f'{level} label is not "<code> <name>": {label!r}')
    code, depth, number, name = match.groups()
    if level != 'C4' and depth != level[1]:
        raise ValueError(f'{level} label has a {depth} code: {label!r}')
    return code, int(number), name


def _clusters(obs) -> tuple[list[dict], np.ndarray]:
    """The C4 clusters in hierarchy order, each with its parents and region, and every row's cluster index."""
    labels = {level: _values(obs, f'{level}_named') for level in LEVELS}
    for level, values in labels.items():
        if np.isin(values, ['', NO_REGION]).any() or any(not value.strip() for value in set(values.tolist())):
            raise ValueError(f'{level}_named holds a blank or NA label')
    regions = _values(obs, 'region')
    c4_names, c4_codes = np.unique(labels['C4'], return_inverse=True)
    clusters = []
    for index, label in enumerate(c4_names):
        rows = c4_codes == index
        parents = {level: _one(labels[level][rows], f'{label}: {level} parent') for level in ('C3', 'C2', 'C1', 'C0')}
        region = _one(regions[rows], f'{label}: region')
        code, number, name = _split(label, 'C4')
        _, c3_number, _ = _split(parents['C3'], 'C3')
        for level in ('C2', 'C1'):
            _split(parents[level], level)
        _, _, c0_name = _split(parents['C0'], 'C0')
        if code.startswith('C3-'):
            # An unsplit C3 cluster keeps its C3 label at C4 and sorts before its (absent) C4 children.
            if label != parents['C3']:
                raise ValueError(f'{label}: a C3-coded C4 label must equal its C3 parent {parents["C3"]!r}')
            number = 0
        elif not code.startswith('C4-'):
            raise ValueError(f'{label}: a C4 label must carry a C4 or C3 code')
        clusters.append({
            'order': (c3_number, number), 'rows': index,
            'group': {'key': label, 'code': code, 'name': name, 'parent': c0_name,
                      'parents': {level: parents[level] for level in ('C3', 'C2', 'C1', 'C0')},
                      'region': None if region == NO_REGION else region},
        })
    clusters.sort(key=lambda cluster: cluster['order'])
    if len({cluster['order'] for cluster in clusters}) != len(clusters):
        raise ValueError('Two C4 clusters share a hierarchy position')
    position = np.empty(len(c4_names), dtype=np.int64)
    for i, cluster in enumerate(clusters):
        position[cluster['rows']] = i
    return [cluster['group'] for cluster in clusters], position[c4_codes]


def _donors(obs) -> tuple[list[dict], np.ndarray, list[dict]]:
    """The donors (units) in Dataset then case-folded order, every row's donor index and the Datasets."""
    donors = _values(obs, 'donor_id')
    datasets = _values(obs, 'Dataset')
    if set(datasets.tolist()) - set(DATASETS):
        raise ValueError(f'Unexpected Dataset values: {sorted(set(datasets.tolist()) - set(DATASETS))}')
    sex, stage, samples = _values(obs, 'sex'), _values(obs, 'development_stage'), _values(obs, 'Sample_ID')
    primary = obs['is_primary_data'][:].astype(bool)
    names, codes = np.unique(donors, return_inverse=True)
    units = []
    for index, donor in enumerate(names):
        rows = codes == index
        dataset = _one(datasets[rows], f'Donor {donor}: Dataset')
        units.append({'index': index, 'unit': {
            'id': donor, 'label': donor, 'group': dataset,
            'sex': _one(sex[rows], f'Donor {donor}: sex'),
            'development_stage': _one(stage[rows], f'Donor {donor}: development_stage'),
            'samples': len(set(samples[rows].tolist())), 'nuclei': int(rows.sum()),
            'primary_data': bool(_one(primary[rows], f'Donor {donor}: is_primary_data')),
        }})
    units.sort(key=lambda entry: (DATASETS.index(entry['unit']['group']), entry['unit']['id'].casefold(), entry['unit']['id']))
    position = np.empty(len(names), dtype=np.int64)
    for i, entry in enumerate(units):
        position[entry['index']] = i
    summary = []
    for dataset in DATASETS:
        rows = datasets == dataset
        if rows.any():
            summary.append({'id': dataset, 'nuclei': int(rows.sum()),
                            'primary_data': bool(_one(primary[rows], f'Dataset {dataset}: is_primary_data'))})
    return [entry['unit'] for entry in units], position[codes], summary


def _features(f) -> list[list[str]]:
    ids = _strings(f['var/_index'][:])
    names = _values(f['var'], 'feature_name')
    if len(set(ids.tolist())) != len(ids):
        raise ValueError('Duplicate Ensembl IDs in var')
    if not np.array_equal(ids, _strings(f['raw/var/_index'][:])) or not np.array_equal(names, _values(f['raw/var'], 'feature_name')):
        raise ValueError('raw/var differs from var')
    return [[str(gene_id), str(name), ''] for gene_id, name in zip(ids, names)]


def aggregate(matrix, pair_of_row: np.ndarray, pairs: int, features: int, chunk_rows: int = CHUNK_ROWS, log=print):
    """Detected nuclei and log sums per (feature, pair), streaming the CSR raw/X group in row chunks.

    Returns (positives, log sums), each features x pairs. Every stored count must be a finite
    positive integer and every row must hold at least one count.
    """
    indptr = matrix['indptr'][:].astype(np.int64)
    rows = len(indptr) - 1
    if rows != len(pair_of_row) or indptr[0] != 0 or np.any(np.diff(indptr) < 0):
        raise ValueError('raw/X indptr does not match the rows')
    positives = np.zeros((features, pairs), dtype=np.int32)
    sums = np.zeros((features, pairs), dtype=np.float64)
    flat_positives, flat_sums = positives.reshape(-1), sums.reshape(-1)
    for start in range(0, rows, chunk_rows):
        stop = min(start + chunk_rows, rows)
        lo, hi = int(indptr[start]), int(indptr[stop])
        counts = matrix['data'][lo:hi]
        columns = matrix['indices'][lo:hi]
        if not (np.isfinite(counts).all() and (counts > 0).all() and (counts == np.floor(counts)).all()):
            raise ValueError(f'Rows {start:,}-{stop:,}: stored raw counts must be finite positive integers')
        if len(columns) and (columns.min() < 0 or columns.max() >= features):
            raise ValueError(f'Rows {start:,}-{stop:,}: feature index out of range')
        local = indptr[start:stop + 1] - lo
        row_of = np.repeat(np.arange(stop - start), np.diff(local))
        totals = np.bincount(row_of, weights=counts, minlength=stop - start)
        if np.any(totals <= 0):
            raise ValueError(f'Rows {start:,}-{stop:,}: a nucleus has no raw counts')
        values = counts.astype(np.float64)
        del counts
        values *= 1e4
        values /= totals[row_of]
        np.log1p(values, out=values)
        del row_of
        chunk = csr_matrix((values, columns, local), shape=(stop - start, features))
        if not chunk.has_canonical_format:
            raise ValueError(f'Rows {start:,}-{stop:,}: unordered or duplicate count entries')
        indicator = csr_matrix((np.ones(stop - start), (pair_of_row[start:stop], np.arange(stop - start))),
                               shape=(pairs, stop - start))
        for target, flat in ((sums, flat_sums), (positives, flat_positives)):
            product = indicator @ chunk
            pair = np.repeat(np.arange(pairs), np.diff(product.indptr))
            index = product.indices.astype(np.int64) * pairs + pair
            if target is positives:
                flat[index] += np.rint(product.data).astype(np.int32)
            else:
                flat[index] += product.data
            del product, pair, index
            chunk.data[:] = 1.0
        del chunk, indicator, values, columns
        log(f'{stop:,}/{rows:,} nuclei')
    return positives, sums


def build(atlas: Path, out: Path, *, generated_at: str, shard_size: int, source_sha256: str | None = None,
          expected: dict | None = PUBLISHED, chunk_rows: int = CHUNK_ROWS, log=print) -> dict:
    """Write the schema-3 release for `atlas` into `out` (absent or empty) and return its manifest.

    `expected` holds the cell, feature and stored-count totals the input must have (the
    published export by default; None skips those checks, for synthetic inputs).
    """
    atlas, out = Path(atlas), Path(out)
    with h5py.File(atlas, 'r') as f:
        obs = f['obs']
        cells = len(obs['_index'])
        genes = _features(f)
        matrix = f['raw/X']
        shape = tuple(int(n) for n in matrix.attrs['shape'])
        if shape != (cells, len(genes)):
            raise ValueError(f'raw/X shape {shape} does not match {cells} nuclei x {len(genes)} features')
        if expected is not None and (cells, len(genes)) != (expected['cells'], expected['features']):
            raise ValueError(f'Expected {expected["cells"]:,} nuclei x {expected["features"]:,} features, found {cells:,} x {len(genes):,}')
        groups, group_of_row = _clusters(obs)
        units, unit_of_row, datasets = _donors(obs)
        deposited = _categorical(obs, 'region')[0].tolist()
        flat = unit_of_row * len(groups) + group_of_row
        pair_keys, pair_of_row = np.unique(flat, return_inverse=True)
        eligible = np.bincount(flat, minlength=len(units) * len(groups)).reshape(len(units), len(groups))
        log(f'{cells:,} nuclei, {len(units)} donors, {len(groups)} C4 clusters, {len(pair_keys):,} donor x cluster pairs')
        positives, sums = aggregate(matrix, pair_of_row.astype(np.int64), len(pair_keys), len(genes), chunk_rows, log)
        stored = int(matrix['indptr'][-1])

    total = int(positives.sum(dtype=np.int64))
    if total != stored:
        raise ValueError(f'Detected nuclei add up to {total:,}, not the {stored:,} stored counts')
    if expected is not None and total != expected['positives']:
        raise ValueError(f'Detected nuclei add up to {total:,}, not the published {expected["positives"]:,}')
    pair_eligible = eligible.reshape(-1)[pair_keys]
    if (positives > pair_eligible[None, :]).any():
        raise ValueError('A donor x cluster pair has more detected than eligible nuclei')
    if int(eligible.sum()) != cells:
        raise ValueError('Eligible nuclei do not add up to the atlas')
    log(f'reconciled: {total:,} detected (feature, nucleus) pairs; {int(eligible.sum()):,} eligible nuclei')

    if source_sha256 is None:
        source_sha256 = digest(atlas)
    metadata = {
        'atlas': ATLAS, 'cohort': COHORT, 'cell_noun': 'nuclei', 'atlas_cells': cells, 'level': 'C4',
        'units': units, 'groups': groups, 'eligible': eligible.tolist(),
        'extra': {
            'datasets': datasets,
            'regions_deposited': deposited,
            'region_names': {label: REGION_NAMES.get(label, label) for label in deposited if label != NO_REGION},
        },
    }
    width = len(units) * len(groups)

    def records():
        full_positives = np.zeros(width, dtype=np.int64)
        full_sums = np.zeros(width, dtype=np.float64)
        for i in range(len(genes)):
            full_positives[pair_keys] = positives[i]
            full_sums[pair_keys] = sums[i]
            p = full_positives.reshape(len(units), len(groups))
            s = full_sums.reshape(len(units), len(groups))
            yield [i, [[p[u].tolist(), s[u].tolist()] for u in range(len(units))]]

    return write_release(
        out, metadata=metadata, genes=genes, records=records(), shard_size=shard_size, generated_at=generated_at,
        metric_contract={
            'cell_total': f"sum of the nucleus's raw/X counts over all {len(genes):,} features (not nCount_RNA)",
            'units': 'donor_id', 'groups': 'C4_named',
        },
        source_sha256={'human_hypomap_h5ad': source_sha256},
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('atlas', type=Path, help='The HYPOMAP snRNA-seq H5AD (CELLxGENE dataset version af06d70d-...)')
    parser.add_argument('out', type=Path, help='An absent or empty output directory')
    parser.add_argument('--generated-at', required=True, help="The release timestamp, e.g. 2026-12-11T00:00:00+00:00")
    parser.add_argument('--shard-size', type=int, default=64)
    args = parser.parse_args()
    build(args.atlas, args.out, generated_at=args.generated_at, shard_size=args.shard_size)


if __name__ == '__main__':
    main()
