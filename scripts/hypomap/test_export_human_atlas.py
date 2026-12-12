"""Checks the human HYPOMAP snRNA-seq exporter end to end on a small synthetic H5AD.

The real input is the 5.2 GB CELLxGENE file (data/hypomap/human/README.md). This fixture
keeps its layout (categorical obs columns, var and raw/var, CSR raw/X) and its traps:
donors of two Datasets interleaved row by row, an unsplit C3 cluster that keeps its C3
label at C4, a C3-100 that text order would put before C3-97, an 'NA' region and one
symbol shared by two features. Every count and log sum is checked against a dense
recomputation, two builds must be byte-identical, and every refusal must fire.
"""
import gzip
import hashlib
import json
from pathlib import Path
import tempfile
import unittest

import h5py
import numpy as np

from export_human_atlas import PUBLISHED, REGION_NAMES, build
from package_release import package

ROOT = Path(__file__).resolve().parents[2]
GENERATED_AT = '2026-12-11T00:00:00+00:00'

# donor_id, Dataset, sex, development_stage, Sample_ID; rows interleave the Datasets.
DONORS = {
    'tA1': ('Tadross', 'female', '63-year-old stage'),
    'TB2': ('Tadross', 'male', '88-year-old stage'),
    'siletti_X': ('Siletti', 'male', '42-year-old stage'),
}
ROW_DONORS = ['tA1', 'siletti_X', 'TB2', 'tA1', 'siletti_X', 'TB2', 'tA1', 'siletti_X', 'TB2', 'tA1', 'siletti_X', 'tA1']
ROW_SAMPLES = ['a1', 'x1', 'b1', 'a2', 'x1', 'b1', 'a1', 'x2', 'b1', 'a1', 'x1', 'a2']
# One row per C4 cluster: C4, C3, C2, C1, C0, region.
CLUSTERS = {
    'C4-5 Mid GABA POMC': ('C3-97 Mid GABA', 'C2-40 Mid', 'C1-9 Neuron-1', 'C0-3 Neuron', 'ARC'),
    'C4-6 Mid GABA AGRP': ('C3-97 Mid GABA', 'C2-40 Mid', 'C1-9 Neuron-1', 'C0-3 Neuron', 'NA'),
    'C3-100 Lateral GLU': ('C3-100 Lateral GLU', 'C2-41 Lateral', 'C1-9 Neuron-1', 'C0-3 Neuron', 'Vent'),
    'C4-2 Astrocytes-1 GFAP': ('C3-3 Astrocytes-1', 'C2-1 Astrocytes-1', 'C1-1 Astrocytes', 'C0-1 AstroEpendymal', 'NA'),
}
ROW_CLUSTERS = ['C4-5 Mid GABA POMC', 'C4-2 Astrocytes-1 GFAP', 'C3-100 Lateral GLU', 'C4-6 Mid GABA AGRP',
                'C4-5 Mid GABA POMC', 'C4-5 Mid GABA POMC', 'C3-100 Lateral GLU', 'C4-6 Mid GABA AGRP',
                'C4-2 Astrocytes-1 GFAP', 'C4-5 Mid GABA POMC', 'C4-5 Mid GABA POMC', 'C4-2 Astrocytes-1 GFAP']
# The hierarchy order: (C3 number, C4 number), an unsplit C3 at C4 number 0.
ORDER = ['C4-2 Astrocytes-1 GFAP', 'C4-5 Mid GABA POMC', 'C4-6 Mid GABA AGRP', 'C3-100 Lateral GLU']
FEATURES = [('ENSG00000115138', 'POMC'), ('ENSG00000200001', 'Y_RNA'), ('ENSG00000200002', 'Y_RNA'),
            ('ENSG00000159723', 'AGRP'), ('ENSG00000101405', 'OXT')]
COUNTS = np.array([
    [12, 0, 1, 0, 0], [0, 3, 0, 0, 1], [1, 0, 0, 0, 40], [0, 0, 2, 9, 0],
    [7, 1, 0, 0, 0], [3, 0, 0, 1, 0], [0, 0, 0, 0, 5], [2, 0, 0, 4, 0],
    [0, 2, 1, 0, 0], [19033, 0, 0, 0, 3], [5, 0, 0, 0, 0], [0, 1, 0, 0, 2],
], dtype=np.float32)


def write_strings(group, name, values):
    group.create_dataset(name, data=np.array(values, dtype=object), dtype=h5py.string_dtype())


def write_categorical(group, name, values, missing=None):
    """A categorical column; the code of row `missing`, if given, is written as -1."""
    categories = sorted(set(values))
    column = group.create_group(name)
    column.attrs['encoding-type'] = 'categorical'
    write_strings(column, 'categories', categories)
    codes = np.array([categories.index(v) for v in values], dtype=np.int16)
    if missing is not None:
        codes[missing] = -1
    column.create_dataset('codes', data=codes)


def obs_defaults() -> dict:
    """The per-row donor attributes the exporter requires to be constant within a donor."""
    return {
        'sex': [DONORS[donor][1] for donor in ROW_DONORS],
        'development_stage': [DONORS[donor][2] for donor in ROW_DONORS],
        'is_primary_data': [DONORS[donor][0] == 'Tadross' for donor in ROW_DONORS],
    }


def write_atlas(path: Path, *, counts=COUNTS, clusters=None, donors=None, raw_names=None, c4=None,
                obs_columns=None, missing=None, ids=None, shape=None, row_columns=None):
    """The synthetic H5AD; keyword arguments break one thing for a refusal test.

    `obs_columns` replaces sex, development_stage or is_primary_data row by row; `missing` is
    an obs (column, row) whose category code is written as -1; `ids` are the Ensembl IDs of
    var and raw/var; `shape` is the raw/X shape attribute; `row_columns` maps a row to the
    feature indices its stored counts are written under, in stored order.
    """
    clusters = clusters or [CLUSTERS[label] for label in ROW_CLUSTERS]
    donors = donors or [DONORS[donor][0] for donor in ROW_DONORS]
    c4 = c4 or ROW_CLUSTERS
    columns = {**obs_defaults(), **(obs_columns or {})}
    missing_column, missing_row = missing or (None, None)
    ids = ids or [feature for feature, _ in FEATURES]

    def categorical(group, name, values):
        write_categorical(group, name, values, missing_row if name == missing_column else None)

    with h5py.File(path, 'w') as f:
        obs = f.create_group('obs')
        write_strings(obs, '_index', [f'nucleus-{i}' for i in range(len(c4))])
        categorical(obs, 'donor_id', ROW_DONORS)
        categorical(obs, 'Dataset', donors)
        categorical(obs, 'sex', columns['sex'])
        categorical(obs, 'development_stage', columns['development_stage'])
        categorical(obs, 'Sample_ID', ROW_SAMPLES)
        obs.create_dataset('is_primary_data', data=np.array(columns['is_primary_data']))
        categorical(obs, 'C4_named', c4)
        for level, i in (('C3', 0), ('C2', 1), ('C1', 2), ('C0', 3)):
            categorical(obs, f'{level}_named', [row[i] for row in clusters])
        categorical(obs, 'region', [row[4] for row in clusters])
        for frame, names in (('var', [name for _, name in FEATURES]), ('raw/var', raw_names or [name for _, name in FEATURES])):
            group = f.create_group(frame)
            write_strings(group, '_index', ids)
            write_categorical(group, 'feature_name', names)
        rows, cols = np.nonzero(counts)
        indices = cols.astype(np.int64)
        for row, replacement in (row_columns or {}).items():
            indices[rows == row] = replacement
        x = f.create_group('raw/X')
        x.attrs['shape'] = shape or counts.shape
        x.create_dataset('data', data=counts[rows, cols].astype(np.float32))
        x.create_dataset('indices', data=indices)
        x.create_dataset('indptr', data=np.concatenate([[0], np.cumsum(np.count_nonzero(counts, axis=1))]).astype(np.int64))


def read_gz(path: Path):
    return json.loads(gzip.decompress(path.read_bytes()))


def release_bytes(out: Path) -> dict:
    return {path.name: path.read_bytes() for path in sorted(out.iterdir())}


class ExportHumanAtlasTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.root = Path(cls.temp.name)
        cls.atlas = cls.root / 'atlas.h5ad'
        write_atlas(cls.atlas)
        cls.out = cls.root / 'export'
        # Chunks of 5 rows: a donor and a cluster each span several chunks.
        cls.manifest = build(cls.atlas, cls.out, generated_at=GENERATED_AT, shard_size=2, expected=None,
                             chunk_rows=5, log=lambda *_: None)
        cls.metadata = read_gz(cls.out / 'metadata.json.gz')
        cls.search = read_gz(cls.out / 'search-index.json.gz')
        cls.records = [record for shard in range(3) for record in read_gz(cls.out / f'genes-{shard:04d}.json.gz')]

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def refuse(self, message, **broken):
        atlas = self.root / f'broken-{len(list(self.root.iterdir()))}.h5ad'
        write_atlas(atlas, **broken)
        out = self.root / f'refused-{atlas.stem}'
        with self.assertRaisesRegex(ValueError, message):
            build(atlas, out, generated_at=GENERATED_AT, shard_size=2, expected=None, log=lambda *_: None)
        self.assertFalse(out.exists() and any(out.iterdir()))

    def test_manifest_names_the_atlas_its_contract_and_source(self):
        manifest = self.manifest
        self.assertEqual((manifest['atlas'], manifest['schema_version']), ('hypomap-human', 3))
        self.assertEqual((manifest['gene_count'], manifest['shard_size']), (5, 2))
        self.assertEqual(manifest['generated_at'], GENERATED_AT)
        self.assertEqual(manifest['metric_contract']['cell_total'],
                         "sum of the nucleus's raw/X counts over all 5 features (not nCount_RNA)")
        self.assertEqual(manifest['source_sha256'], {'human_hypomap_h5ad': hashlib.sha256(self.atlas.read_bytes()).hexdigest()})

    def test_donors_follow_dataset_then_case_folded_order(self):
        units = self.metadata['units']
        self.assertEqual([unit['id'] for unit in units], ['tA1', 'TB2', 'siletti_X'])
        self.assertEqual(units[0], {'id': 'tA1', 'label': 'tA1', 'group': 'Tadross', 'sex': 'female',
                                    'development_stage': '63-year-old stage', 'samples': 2, 'nuclei': 5,
                                    'primary_data': True})
        self.assertEqual((units[2]['group'], units[2]['primary_data'], units[2]['samples']), ('Siletti', False, 2))
        self.assertEqual(self.metadata['extra']['datasets'], [
            {'id': 'Tadross', 'nuclei': 8, 'primary_data': True}, {'id': 'Siletti', 'nuclei': 4, 'primary_data': False}])

    def test_clusters_follow_the_hierarchy_never_text_order(self):
        groups = self.metadata['groups']
        self.assertEqual([group['key'] for group in groups], ORDER)
        self.assertEqual(groups[1], {
            'key': 'C4-5 Mid GABA POMC', 'code': 'C4-5', 'name': 'Mid GABA POMC', 'parent': 'Neuron',
            'parents': {'C3': 'C3-97 Mid GABA', 'C2': 'C2-40 Mid', 'C1': 'C1-9 Neuron-1', 'C0': 'C0-3 Neuron'},
            'region': 'ARC'})
        unsplit = groups[3]
        self.assertEqual((unsplit['code'], unsplit['name'], unsplit['parents']['C3'], unsplit['region']),
                         ('C3-100', 'Lateral GLU', 'C3-100 Lateral GLU', 'Vent'))
        self.assertEqual([group['region'] for group in groups], [None, 'ARC', None, 'Vent'])
        self.assertEqual(groups[0]['parent'], 'AstroEpendymal')
        extra = self.metadata['extra']
        self.assertEqual(extra['regions_deposited'], ['ARC', 'NA', 'Vent'])
        self.assertEqual(extra['region_names'], {'ARC': 'Arcuate nucleus', 'Vent': 'Ventricular hypothalamus'})
        self.assertEqual(REGION_NAMES['Fx/OT/ac'], 'Fornix / Optic tract / Anterior commissure')
        self.assertEqual(REGION_NAMES['Perivent'], 'Periventricular hypothalamus')

    def test_eligible_nuclei_per_donor_and_cluster(self):
        expected = [[sum(1 for d, c in zip(ROW_DONORS, ROW_CLUSTERS) if d == donor and c == cluster) for cluster in ORDER]
                    for donor in ('tA1', 'TB2', 'siletti_X')]
        self.assertEqual(self.metadata['eligible'], expected)
        self.assertEqual(sum(map(sum, expected)), len(ROW_DONORS))
        self.assertEqual(self.metadata['atlas_cells'], len(ROW_DONORS))

    def test_every_count_and_log_sum_matches_a_dense_recomputation(self):
        totals = COUNTS.astype(np.float64).sum(axis=1)
        for position, record in enumerate(self.records):
            self.assertEqual(record[0], position)
            for u, donor in enumerate(('tA1', 'TB2', 'siletti_X')):
                positives, sums = record[1][u]
                for g, cluster in enumerate(ORDER):
                    rows = [i for i, (d, c) in enumerate(zip(ROW_DONORS, ROW_CLUSTERS)) if d == donor and c == cluster]
                    detected = [i for i in rows if COUNTS[i, position] >= 1]
                    expected = sum(float(np.log1p(1e4 * float(COUNTS[i, position]) / totals[i])) for i in detected)
                    self.assertEqual(positives[g], len(detected), (position, donor, cluster))
                    self.assertAlmostEqual(sums[g], round(expected, 6), places=6, msg=(position, donor, cluster))
        self.assertEqual(sum(sum(sum(pair[0]) for pair in record[1]) for record in self.records), int(np.count_nonzero(COUNTS)))

    def test_a_shared_symbol_lists_both_features_and_ids_are_keys(self):
        self.assertEqual(self.search['genes'][1], ['ENSG00000200001', 'Y_RNA', ''])
        self.assertEqual(self.search['current_symbols']['y_rna'], [1, 2])
        self.assertEqual(self.search['current_symbols']['pomc'], [0])
        self.assertEqual(self.search['current_symbols']['ensg00000115138'], [0])
        self.assertEqual(self.search['aliases'], {})

    def test_two_builds_are_byte_identical_and_package(self):
        again = self.root / 'again'
        build(self.atlas, again, generated_at=GENERATED_AT, shard_size=2, expected=None, log=lambda *_: None)
        self.assertEqual(release_bytes(again), release_bytes(self.out))
        first, second = self.root / 'first.tar.gz', self.root / 'second.tar.gz'
        package(self.out, first)
        package(again, second)
        self.assertEqual(first.read_bytes(), second.read_bytes())

    def test_the_published_shape_is_required_by_default(self):
        with self.assertRaisesRegex(ValueError, 'Expected 433,369 nuclei x 36,924 features'):
            build(self.atlas, self.root / 'published', generated_at=GENERATED_AT, shard_size=2, log=lambda *_: None)
        self.assertEqual(PUBLISHED, {'cells': 433_369, 'features': 36_924, 'positives': 1_150_647_101})

    def test_a_cluster_with_two_parents_is_refused(self):
        clusters = [CLUSTERS[label] for label in ROW_CLUSTERS]
        clusters[4] = ('C3-98 Other', *clusters[4][1:])
        self.refuse('C4-5 Mid GABA POMC: C3 parent: expected one value', clusters=clusters)
        clusters = [CLUSTERS[label] for label in ROW_CLUSTERS]
        clusters[3] = (*clusters[3][:3], 'C0-1 AstroEpendymal', clusters[3][4])
        self.refuse('C4-6 Mid GABA AGRP: C0 parent: expected one value', clusters=clusters)

    def test_a_cluster_with_two_regions_is_refused(self):
        clusters = [CLUSTERS[label] for label in ROW_CLUSTERS]
        clusters[5] = (*clusters[5][:4], 'VMH')
        self.refuse('C4-5 Mid GABA POMC: region: expected one value', clusters=clusters)

    def test_a_non_integer_count_is_refused(self):
        counts = COUNTS.copy()
        counts[3, 2] = 2.5
        self.refuse('stored raw counts must be finite positive integers', counts=counts)

    def test_a_nucleus_without_counts_is_refused(self):
        counts = COUNTS.copy()
        counts[6] = 0
        self.refuse('a nucleus has no raw counts', counts=counts)

    def test_hierarchy_donor_and_feature_refusals(self):
        self.refuse('C4_named holds a blank or NA label', c4=['NA' if c == 'C4-6 Mid GABA AGRP' else c for c in ROW_CLUSTERS])
        donors = [DONORS[donor][0] for donor in ROW_DONORS]
        donors[3] = 'Siletti'
        self.refuse('Donor tA1: Dataset: expected one value', donors=donors)
        self.refuse('raw/var differs from var', raw_names=['POMC', 'Y_RNA', 'Y_RNA', 'AGRP', 'OXT2'])
        clusters = [CLUSTERS[label] for label in ROW_CLUSTERS]
        clusters = [('C3-99 Lateral GLU', *row[1:]) if row[0] == 'C3-100 Lateral GLU' else row for row in clusters]
        self.refuse('a C3-coded C4 label must equal its C3 parent', clusters=clusters)

    def test_a_missing_category_code_is_refused(self):
        for column, row in (('region', 4), ('C2_named', 0), ('donor_id', 7)):
            with self.subTest(column=column):
                self.refuse(rf'{column} has a missing \(-1\) or out-of-range code', missing=(column, row))

    def test_duplicate_ensembl_ids_are_refused(self):
        ids = [feature for feature, _ in FEATURES]
        ids[2] = ids[1]
        self.refuse('Duplicate Ensembl IDs in var', ids=ids)

    def test_a_raw_x_shape_that_disagrees_with_obs_or_var_is_refused(self):
        self.refuse(r'raw/X shape \(12, 6\) does not match 12 nuclei x 5 features', shape=(12, 6))
        self.refuse(r'raw/X shape \(13, 5\) does not match 12 nuclei x 5 features', shape=(13, 5))

    def test_unordered_or_duplicate_count_entries_are_refused(self):
        # Row 0 stores counts for features 0 and 2.
        self.refuse('unordered or duplicate count entries', row_columns={0: [2, 0]})
        self.refuse('unordered or duplicate count entries', row_columns={0: [2, 2]})

    def test_a_donor_with_two_sexes_ages_or_primary_flags_is_refused(self):
        # Rows 0 and 3 are both donor tA1.
        for column, value in (('sex', 'male'), ('development_stage', '64-year-old stage'), ('is_primary_data', False)):
            with self.subTest(column=column):
                values = obs_defaults()[column]
                values[3] = value
                self.refuse(f'Donor tA1: {column}: expected one value', obs_columns={column: values})
        # Each donor is consistent, but the Tadross Dataset mixes primary-data flags.
        values = [flag and donor != 'TB2' for flag, donor in zip(obs_defaults()['is_primary_data'], ROW_DONORS)]
        self.refuse('Dataset Tadross: is_primary_data: expected one value', obs_columns={'is_primary_data': values})

    def test_detected_counts_that_miss_the_published_total_are_refused(self):
        stored = int(np.count_nonzero(COUNTS))
        expected = {'cells': len(ROW_DONORS), 'features': len(FEATURES), 'positives': stored + 1}
        out = self.root / 'unpublished-total'
        with self.assertRaisesRegex(ValueError, f'Detected nuclei add up to {stored:,}, not the published {stored + 1:,}$'):
            build(self.atlas, out, generated_at=GENERATED_AT, shard_size=2, expected=expected, log=lambda *_: None)
        self.assertFalse(out.exists())

    def test_tracked_pins_agree(self):
        provenance = json.loads((ROOT / 'data' / 'hypomap' / 'human' / 'provenance.json').read_text(encoding='utf-8'))
        pin = json.loads((ROOT / 'hypomap-human-release.json').read_text(encoding='utf-8'))
        release = provenance['release']
        self.assertEqual({key: release[key] for key in pin}, pin)
        self.assertRegex(release['tag'], r'^hypomap-human-\d{4}-\d{2}-\d{2}$')
        self.assertEqual(release['generatedAt'], f'{release["tag"][-10:]}T00:00:00+00:00')
        self.assertEqual((release['shardSize'], release['logSumDecimals']), (64, 6))
        atlas = provenance['atlas']
        self.assertEqual((atlas['bytes'], atlas['sha256']),
                         (5_231_283_640, 'be57c19981e67a76f7ff0f1c6005cd5c9d550e47d3f742c2123b2c9062bb7b43'))
        self.assertEqual((atlas['cells'], atlas['features']), (PUBLISHED['cells'], PUBLISHED['features']))


if __name__ == '__main__':
    unittest.main()
