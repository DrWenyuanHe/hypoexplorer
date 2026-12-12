"""Checks the schema-3 writer (cell_atlas_wire.py) the human and macaque builders share.

A small synthetic atlas: two units in two unit groups, three groups, four features (two
sharing a symbol). The release must be byte-reproducible, pass package_release.package,
hold exactly what the TypeScript reader (src/search/singlecell/cellWire.ts) expects, and
refuse every malformed input before anything is left on disk.
"""
import copy
import gzip
import hashlib
import json
from pathlib import Path
import tempfile
import unittest

import cell_atlas_wire as wire
from cell_atlas_wire import SCHEMA_VERSION, gzip_bytes, search_index, write_release
from export_atlas import gzip_bytes as mouse_gzip_bytes
from package_release import package

METADATA = {
    'atlas': 'hypomap-human',
    'cohort': 'Synthetic cohort',
    'cell_noun': 'nuclei',
    'atlas_cells': 40,
    'level': 'C4',
    'units': [{'id': 'donorA', 'label': 'Donor A', 'group': 'Tadross', 'sex': 'female'},
              {'id': 'donorB', 'label': 'Donor B', 'group': 'Siletti', 'sex': 'male'}],
    'groups': [{'key': 'C4-1 A', 'code': 'C4-1', 'name': 'A', 'parent': 'Neuron', 'region': None},
               {'key': 'C4-2 B', 'code': 'C4-2', 'name': 'B', 'parent': 'Neuron', 'region': 'Arcuate nucleus'},
               {'key': 'C4-3 C', 'code': 'C4-3', 'name': 'C', 'parent': None, 'region': None}],
    'eligible': [[10, 5, 0], [20, 0, 5]],
    'extra': {'datasets': ['Tadross', 'Siletti']},
}
GENES = [('ENSG01', 'POMC', 'proopiomelanocortin'), ('ENSG02', 'Y_RNA', ''), ('ENSG03', 'Y_RNA', ''),
         ('IL-5R alpha', 'IL-5R alpha', '')]
RECORDS = [
    [0, [[[4, 0, 0], [6.123456789, 0, 0]], [[2, 0, 1], [1.5, 0, 0.25]]]],
    [1, [None, [[0, 0, 0], [0, 0, 0]]]],
    [2, [[[1, 1, 0], [0.1, 0.2, 0]], None]],
    [3, [[[0, 0, 0], [-0.0, 0, 0]], [[0, 0, 0], [0, 0, 0]]]],
]
CONTRACT = {'cell_total': "sum of the nucleus's raw counts over all features"}
SOURCES = {'synthetic_h5ad': 'ab' * 32}


def build(out: Path, **overrides) -> dict:
    options = {'metadata': METADATA, 'genes': GENES, 'records': iter(RECORDS), 'shard_size': 3,
               'generated_at': '2026-12-11T00:00:00+00:00', 'metric_contract': CONTRACT, 'source_sha256': SOURCES}
    options.update(overrides)
    return write_release(out, **options)


def read_json(path: Path):
    return json.loads(gzip.decompress(path.read_bytes()))


class CellAtlasWireTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def test_gzip_bytes_match_the_mouse_exporter(self):
        for payload in (b'', b'{"a":1}', json.dumps(METADATA).encode() * 50):
            for level in (4, 9):
                self.assertEqual(gzip_bytes(payload, level), mouse_gzip_bytes(payload, level))
        header = gzip_bytes(b'x', 9)[:10]
        self.assertEqual(header[4:8], b'\0\0\0\0')  # mtime 0
        self.assertEqual(header[9], 255)  # OS unknown, on every platform
        self.assertEqual(header[3] & 0x08, 0)  # no file name

    def test_writes_the_schema_3_release_the_client_reads(self):
        manifest = build(self.root / 'release')
        out = self.root / 'release'
        self.assertEqual(manifest['schema_version'], SCHEMA_VERSION)
        self.assertEqual(manifest['atlas'], 'hypomap-human')
        self.assertEqual((manifest['gene_count'], manifest['shard_size']), (4, 3))
        self.assertEqual([f['path'] for f in manifest['files']],
                         ['metadata.json.gz', 'search-index.json.gz', 'genes-0000.json.gz', 'genes-0001.json.gz'])
        self.assertEqual(manifest['metric_contract'], {
            'positivity': 'raw count >= 1', 'normalization': 'ln(1 + 10000 * count / cell total)',
            'cell_total': CONTRACT['cell_total'], 'log_sum_decimals': 6})
        self.assertEqual(manifest['source_sha256'], SOURCES)
        self.assertEqual(json.loads((out / 'manifest.json').read_bytes()), manifest)
        self.assertNotIn(b'\r\n', (out / 'manifest.json').read_bytes())
        for entry in manifest['files']:
            data = (out / entry['path']).read_bytes()
            self.assertEqual((len(data), hashlib.sha256(data).hexdigest()), (entry['bytes'], entry['sha256']))
        self.assertEqual(read_json(out / 'metadata.json.gz'), METADATA)
        index = read_json(out / 'search-index.json.gz')
        self.assertEqual(index['genes'][0], ['ENSG01', 'POMC', 'proopiomelanocortin'])
        # A symbol and an id are both keys; a shared symbol lists both positions (the client calls it ambiguous).
        self.assertEqual(index['current_symbols']['pomc'], [0])
        self.assertEqual(index['current_symbols']['ensg01'], [0])
        self.assertEqual(index['current_symbols']['y_rna'], [1, 2])
        self.assertEqual(index['current_symbols']['ensg03'], [2])
        # An internal space is kept; a symbol equal to its id is keyed once.
        self.assertEqual(index['current_symbols']['il-5r alpha'], [3])
        self.assertEqual((index['aliases'], index['outside_export_candidates']), ({}, {}))
        first = read_json(out / 'genes-0000.json.gz')
        self.assertEqual(first[0], [0, [[[4, 0, 0], [6.123457, 0, 0]], [[2, 0, 1], [1.5, 0, 0.25]]]])
        self.assertEqual(first[1], [1, [None, [[0, 0, 0], [0, 0, 0]]]])
        last = read_json(out / 'genes-0001.json.gz')
        # -0.0 is written as 0.
        self.assertEqual(json.dumps(last), '[[3, [[[0, 0, 0], [0, 0, 0]], [[0, 0, 0], [0, 0, 0]]]]]')

    def test_two_builds_are_byte_identical_and_package_unchanged(self):
        build(self.root / 'one')
        build(self.root / 'two', records=(copy.deepcopy(record) for record in RECORDS))
        names = sorted(path.name for path in (self.root / 'one').iterdir())
        self.assertEqual(names, sorted(path.name for path in (self.root / 'two').iterdir()))
        for name in names:
            self.assertEqual((self.root / 'one' / name).read_bytes(), (self.root / 'two' / name).read_bytes(), name)
        package(self.root / 'one', self.root / 'one.tar.gz')
        package(self.root / 'two', self.root / 'two.tar.gz')
        self.assertEqual((self.root / 'one.tar.gz').read_bytes(), (self.root / 'two.tar.gz').read_bytes())

    def test_accepts_numpy_counts(self):
        import numpy as np
        records = [[np.int64(i), [None if pair is None else [np.array(pair[0], dtype=np.int64), np.array(pair[1], dtype=np.float64)]
                                  for pair in units]] for i, units in RECORDS]
        metadata = {**METADATA, 'eligible': [list(row) for row in np.array(METADATA['eligible'], dtype=np.int64)], 'atlas_cells': np.int64(40)}
        build(self.root / 'numpy', records=iter(records), metadata=metadata)
        build(self.root / 'plain')
        for name in ('metadata.json.gz', 'genes-0000.json.gz', 'genes-0001.json.gz', 'manifest.json'):
            self.assertEqual((self.root / 'numpy' / name).read_bytes(), (self.root / 'plain' / name).read_bytes(), name)

    def test_search_index_refuses_keys_the_client_could_not_match(self):
        for gene in [('ENSG1', 'Pömc', ''), ('ENSG1', ' POMC', ''), ('ENSG1', '', ''), ('ENSG°', 'POMC', ''), ('ENSG1', 'POMC')]:
            with self.subTest(gene=gene), self.assertRaises(ValueError):
                search_index([gene])
        with self.assertRaises(ValueError):
            search_index([('ENSG1', 'POMC', '')], {'Pomc1': [0]})
        with self.assertRaises(ValueError):
            search_index([('ENSG1', 'POMC', '')], {'pomc1': [1]})
        self.assertEqual(search_index([('ENSG1', 'POMC', '')], {'pomc1': [0]})['aliases'], {'pomc1': [0]})

    def test_refuses_every_malformed_input_and_leaves_nothing(self):
        def metadata(**change):
            return {**copy.deepcopy(METADATA), **change}

        def record(position, *edits):
            records = copy.deepcopy(RECORDS)
            for edit in edits:
                edit(records[position])
            return iter(records)

        unit = copy.deepcopy(METADATA['units'][0])
        group = copy.deepcopy(METADATA['groups'][0])
        cases = {
            'unknown atlas': {'metadata': metadata(atlas='hypomap-mouse')},
            'missing key': {'metadata': {k: v for k, v in METADATA.items() if k != 'extra'}},
            'extra key': {'metadata': metadata(other=1)},
            'cell noun': {'metadata': metadata(cell_noun='spots')},
            'atlas cells': {'metadata': metadata(atlas_cells=-1)},
            'empty cohort': {'metadata': metadata(cohort='')},
            'extra not a dict': {'metadata': metadata(extra=[])},
            'unit without group': {'metadata': metadata(units=[{'id': 'a', 'label': 'A'}, unit])},
            'group without parent': {'metadata': metadata(groups=[{'key': 'k', 'code': 'c', 'name': 'n'}, *METADATA['groups'][1:]])},
            'duplicate unit id': {'metadata': metadata(units=[unit, unit])},
            'duplicate group key': {'metadata': metadata(groups=[group, group, METADATA['groups'][2]])},
            'eligible shape': {'metadata': metadata(eligible=[[10, 5, 0]])},
            'eligible row shape': {'metadata': metadata(eligible=[[10, 5], [20, 0, 5]])},
            'negative eligible': {'metadata': metadata(eligible=[[10, -5, 0], [20, 0, 5]])},
            'fractional eligible': {'metadata': metadata(eligible=[[10, 5.5, 0], [20, 0, 5]])},
            'out of order': {'records': iter([RECORDS[1], RECORDS[0], *RECORDS[2:]])},
            'too few records': {'records': iter(RECORDS[:3])},
            'too many records': {'records': iter([*RECORDS, [4, [None, None]]])},
            'unit count': {'records': record(0, lambda r: r[1].pop())},
            'group count': {'records': record(0, lambda r: r[1][0][0].pop())},
            'detected above eligible': {'records': record(0, lambda r: r[1][0][0].__setitem__(1, 6))},
            'negative detected': {'records': record(0, lambda r: r[1][0][0].__setitem__(0, -1))},
            'fractional detected': {'records': record(0, lambda r: r[1][0][0].__setitem__(0, 1.5))},
            'log sum without detection': {'records': record(1, lambda r: r[1][1][1].__setitem__(0, 0.5))},
            'negative log sum': {'records': record(0, lambda r: r[1][0][1].__setitem__(0, -0.5))},
            'NaN log sum': {'records': record(0, lambda r: r[1][0][1].__setitem__(0, float('nan')))},
            'pair shape': {'records': record(0, lambda r: r[1].__setitem__(0, [[4, 0, 0]]))},
            'shard size': {'shard_size': 0},
            'no timestamp': {'generated_at': ''},
            'no sources': {'source_sha256': {}},
        }
        for label, change in cases.items():
            with self.subTest(label), tempfile.TemporaryDirectory() as temp:
                out = Path(temp) / 'release'
                with self.assertRaises(ValueError):
                    build(out, **change)
                self.assertEqual(list(out.iterdir()) if out.exists() else [], [])

    def test_refuses_an_output_directory_with_files(self):
        out = self.root / 'used'
        out.mkdir()
        (out / 'stale.json').write_text('{}')
        with self.assertRaises(ValueError):
            build(out)
        build(self.root / 'empty-is-fine')

    def test_module_does_not_import_the_mouse_exporter(self):
        # A builder elsewhere (scripts/macaque-atlas) imports this module by path; it must not
        # pull in export_atlas, whose name another directory may reuse.
        source = Path(wire.__file__).read_text(encoding='utf-8')
        self.assertNotIn('import export_atlas', source)
        self.assertNotIn('from export_atlas', source)


if __name__ == '__main__':
    unittest.main()
