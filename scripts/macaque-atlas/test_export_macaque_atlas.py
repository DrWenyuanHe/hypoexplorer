"""Checks the macaque exporter (export_macaque_atlas.py) and the pin writer of build_macaque_release.py.

A synthetic atlas: two animals (one Normal, one Obese), four aggregated populations of which
meta.js registers three, five features (among them the lower-case 'ar' and 'IL-5R alpha',
whose internal space the search index keeps). The release must be byte-reproducible, pass
package_release.package, carry the registered populations with their names and classes, add
the HGNC aliases a synthetic nomenclature.tsv gives, and refuse aggregates that disagree
with the pinned nuclei, features, populations, meta.js or aliases.
"""
import copy
import gzip
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

import export_macaque_atlas as exporter
from build_macaque_release import json_text

sys.path.insert(0, str(exporter.ROOT / 'scripts' / 'hypomap'))
from package_release import package  # noqa: E402

FEATURES = ['POMC', 'AGRP', 'ar', 'IL-5R alpha', 'T']
POPULATIONS = ['e9', 'i23', 'e27', 'Ast1']  # registry order; e27 is not registered
NUCLEI = {'HCA_Macaque001_S001': [10, 6, 2, 12], 'HCA_Macaque001_S004': [8, 5, 1, 20]}
# Per animal, per feature, per population: detected nuclei and log sums.
DETECTED = {
    'HCA_Macaque001_S001': [[7, 3, 0, 1], [0, 4, 0, 0], [1, 0, 0, 0], [0, 0, 0, 2], [0, 0, 1, 0]],
    'HCA_Macaque001_S004': [[6, 2, 1, 0], [1, 5, 0, 0], [0, 0, 0, 0], [0, 1, 0, 0], [0, 0, 0, 3]],
}
LOGSUM = {
    'HCA_Macaque001_S001': [[20.1234567890123, 4.5, 0, 0.693147180559945], [0, 9.25, 0, 0], [1.25, 0, 0, 0],
                            [0, 0, 0, 3.0000004], [0, 0, 0.5, 0]],
    'HCA_Macaque001_S004': [[15.5, 2.0000006, 1, 0], [0.75, 10, 0, 0], [0, 0, 0, 0], [0, 1.5, 0, 0], [0, 0, 0, 4.5]],
}
# nomenclature.tsv rows: only an HGNC previous symbol or alias of one current symbol that no
# feature holds becomes an alias ('T' -> TBXT). The others test each exclusion.
NOMENCLATURE = [
    ['symbol', 'authority', 'status', 'current_symbol', 'gene_name', 'aliases', 'previous_symbols', 'authority_id', 'locus_type', 'n_datasets'],
    ['T', 'HGNC', 'previous', 'TBXT', 'T-box transcription factor T', '', 'T', 'HGNC:11515', 'gene with protein product', '1'],
    ['T', 'MGI', 'current', 'T', 'brachyury', '', '', 'MGI:98472', 'protein coding gene', '1'],
    ['AGRP', 'HGNC', 'current', 'AGRP', 'agouti related neuropeptide', '', '', 'HGNC:330', 'gene with protein product', '1'],
    ['ar', 'HGNC', 'alias', 'AR|ARX', 'two genes', '', '', '', '', '1'],
    ['IL-5R alpha', 'HGNC', 'alias', 'POMC', 'a current symbol a feature holds', '', '', '', '', '1'],
    ['POMC', 'MGI', 'previous', 'Pomc2', 'another authority', '', '', '', '', '1'],
    ['Agrp', 'HGNC', 'previous', 'AGRP2', 'a case variant no feature stores', '', '', '', '', '1'],
    ['NOTSTORED', 'HGNC', 'previous', 'XYZ1', 'not a feature', '', '', '', '', '1'],
]
ALIASES = {'tbxt': [4]}
ALIASES_SHA256 = hashlib.sha256(b'{"tbxt":[4]}').hexdigest()

META = {
    'populations': ['Ast1', 'e9', 'i23'],
    'labels': {'Ast1': 'Ast1 (Astrocyte 1)', 'e9': 'e9 (POMC/TBX3)', 'i23': 'i23 (AGRP/MCTP2)'},
    'types': {'Ast1': 'Non-neuronal', 'e9': 'Glutamatergic', 'i23': 'GABAergic'},
}


def meta_js(meta: dict) -> bytes:
    return ('// AUTO-GENERATED test registry\nvar HX_MACAQUE_SNRNA_META = ' + json.dumps(meta) + ';\n').encode('utf-8')


def provenance(meta_bytes: bytes) -> dict:
    return {
        'inputs': [
            {'file': f'{animal}.rds', 'animal': animal, 'group': group, 'bytes': 1, 'sha256': 'ab' * 32,
             'nuclei': sum(NUCLEI[animal])}
            for animal, group in (('HCA_Macaque001_S001', 'Normal'), ('HCA_Macaque001_S004', 'Obese'))
        ],
        'object': {'features': len(FEATURES), 'featuresSha256': hashlib.sha256('\n'.join(FEATURES).encode()).hexdigest()},
        'registry': {'file': 'public/datasets/macaque_snrna/meta.js', 'sha256': hashlib.sha256(meta_bytes).hexdigest(),
                     'unregistered': ['e27']},
        'symbolAliases': {'file': 'data/nomenclature/nomenclature.tsv', 'aliases': len(ALIASES), 'contentSha256': ALIASES_SHA256},
        'populations': [{'id': pop, 'nuclei': [NUCLEI[a][i] for a in NUCLEI]} for i, pop in enumerate(POPULATIONS)],
    }


def write_tsv(path: Path, header: list[str], rows: list[list]) -> None:
    text = '\t'.join(header) + '\n' + ''.join('\t'.join(str(v) for v in row) + '\n' for row in rows)
    if path.suffix == '.gz':
        path.write_bytes(gzip.compress(text.encode()))
    else:
        path.write_text(text, encoding='utf-8', newline='\n')


def write_aggregates(directory: Path, nuclei=NUCLEI, populations=POPULATIONS, features=FEATURES) -> None:
    directory.mkdir(parents=True)
    for animal in NUCLEI:
        files = exporter.aggregate_files(animal)
        write_tsv(directory / files['detected'], ['gene', *populations],
                  [[f, *row] for f, row in zip(features, DETECTED[animal])])
        write_tsv(directory / files['logsum'], ['gene', *populations],
                  [[f, *row] for f, row in zip(features, LOGSUM[animal])])
        write_tsv(directory / files['nuclei'], ['population', 'nuclei'], [[p, n] for p, n in zip(populations, nuclei[animal])])


class ExportMacaqueAtlasTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.meta_bytes = meta_js(META)
        self.meta = self.root / 'meta.js'
        self.meta.write_bytes(self.meta_bytes)
        self.provenance = provenance(self.meta_bytes)
        self.aggregates = self.root / 'aggregates'
        write_aggregates(self.aggregates)
        self.nomenclature = self.root / 'nomenclature.tsv'
        self.nomenclature.write_text(''.join('\t'.join(row) + '\n' for row in NOMENCLATURE), encoding='utf-8', newline='\n')

    def tearDown(self):
        self.temp.cleanup()

    def export(self, out: str, provenance=None, aggregates=None, meta=None, pin_aliases=False) -> dict:
        return exporter.export(aggregates or self.aggregates, self.root / out, provenance=provenance or self.provenance,
                               generated_at='2026-12-11T00:00:00+00:00', shard_size=2, meta_path=meta or self.meta,
                               nomenclature_path=self.nomenclature, pin_aliases=pin_aliases)

    def read(self, out: str, name: str):
        return json.loads(gzip.decompress((self.root / out / name).read_bytes()))

    def test_release_is_byte_reproducible_and_packages(self):
        first, second = self.export('a'), self.export('b')
        self.assertEqual(first, second)
        names = sorted(p.name for p in (self.root / 'a').iterdir())
        self.assertEqual(names, sorted(p.name for p in (self.root / 'b').iterdir()))
        for name in names:
            self.assertEqual((self.root / 'a' / name).read_bytes(), (self.root / 'b' / name).read_bytes(), name)
        package(self.root / 'a', self.root / 'a.tar.gz')
        package(self.root / 'b', self.root / 'b.tar.gz')
        self.assertEqual((self.root / 'a.tar.gz').read_bytes(), (self.root / 'b.tar.gz').read_bytes())
        self.assertEqual(first['atlas'], 'macaque-atlas')
        self.assertEqual(first['schema_version'], 3)
        self.assertEqual((first['gene_count'], first['shard_size']), (5, 2))
        self.assertEqual(sorted(first['source_sha256']), ['aggregates_content', 'aliases_content', 'inputs', 'registry'])
        self.assertEqual(first['source_sha256']['aliases_content'], {'data/nomenclature/nomenclature.tsv': ALIASES_SHA256})
        self.assertIn('not nCount_RNA', first['metric_contract']['cell_total'])

    def test_metadata_carries_registered_populations_and_animal_groups(self):
        self.export('a')
        metadata = self.read('a', 'metadata.json.gz')
        self.assertEqual((metadata['atlas'], metadata['cell_noun'], metadata['level']), ('macaque-atlas', 'nuclei', 'registered'))
        self.assertEqual(metadata['atlas_cells'], 30 + 34)
        self.assertEqual(metadata['units'], [
            {'id': 'HCA_Macaque001_S001', 'label': 'S001 (Normal)', 'group': 'Normal'},
            {'id': 'HCA_Macaque001_S004', 'label': 'S004 (Obese)', 'group': 'Obese'},
        ])
        # meta.js order, names from inside the label's parentheses, classes from its types.
        self.assertEqual(metadata['groups'], [
            {'key': 'Ast1', 'code': 'Ast1', 'name': 'Astrocyte 1', 'parent': 'Non-neuronal'},
            {'key': 'e9', 'code': 'e9', 'name': 'POMC/TBX3', 'parent': 'Glutamatergic'},
            {'key': 'i23', 'code': 'i23', 'name': 'AGRP/MCTP2', 'parent': 'GABAergic'},
        ])
        self.assertEqual(metadata['eligible'], [[12, 10, 6], [20, 8, 5]])
        self.assertEqual(metadata['extra']['unregistered'], {'e27': [2, 1]})
        self.assertEqual(metadata['extra']['min_cells'], 15)
        self.assertIn('mostly HGNC-style', metadata['extra']['feature_space'])

    def test_records_follow_the_registered_order_and_round_log_sums(self):
        self.export('a')
        shard = self.read('a', 'genes-0000.json.gz')
        self.assertEqual(shard[0], [0, [[[1, 7, 3], [0.693147, 20.123457, 4.5]], [[0, 6, 2], [0, 15.5, 2.000001]]]])
        index = self.read('a', 'search-index.json.gz')
        self.assertEqual(index['genes'][2], ['ar', 'ar', ''])
        self.assertEqual(index['current_symbols']['ar'], [2])
        self.assertEqual(index['current_symbols']['il-5r alpha'], [3])
        self.assertEqual(index['current_symbols']['t'], [4])
        last = self.read('a', 'genes-0002.json.gz')
        self.assertEqual(last, [[4, [[[0, 0, 0], [0, 0, 0]], [[3, 0, 0], [4.5, 0, 0]]]]])

    def test_search_index_adds_the_hgnc_current_symbol_of_a_stored_previous_symbol(self):
        self.assertEqual(exporter.hgnc_aliases(FEATURES, self.nomenclature), ALIASES)
        self.assertEqual(exporter.aliases_sha256(ALIASES), ALIASES_SHA256)
        self.export('a')
        index = self.read('a', 'search-index.json.gz')
        self.assertEqual(index['aliases'], ALIASES)
        self.assertNotIn('tbxt', index['current_symbols'])

    def test_refuses_aliases_that_differ_from_the_pin_and_pins_them_on_request(self):
        with self.nomenclature.open('a', encoding='utf-8', newline='\n') as stream:
            stream.write('AGRP\tHGNC\tprevious\tAGRP1\tnow an alias\t\t\t\t\t1\n')
        with self.assertRaisesRegex(ValueError, 'The 2 HGNC aliases nomenclature.tsv gives the features .* differ from the symbolAliases pin'):
            self.export('a')
        repinned = copy.deepcopy(self.provenance)
        repinned['symbolAliases'].update(aliases=0, contentSha256='')
        self.export('b', provenance=repinned, pin_aliases=True)
        expected = {'agrp1': [1], 'tbxt': [4]}
        self.assertEqual(repinned['symbolAliases'], {'file': 'data/nomenclature/nomenclature.tsv', 'aliases': 2,
                                                     'contentSha256': exporter.aliases_sha256(expected)})
        self.assertEqual(self.read('b', 'search-index.json.gz')['aliases'], expected)

    def test_refuses_nuclei_that_differ_from_the_pins(self):
        changed = copy.deepcopy(NUCLEI)
        changed['HCA_Macaque001_S004'][1] += 1
        other = self.root / 'other'
        write_aggregates(other, nuclei=changed)
        with self.assertRaisesRegex(ValueError, 'nuclei differ from the pins at i23'):
            self.export('a', aggregates=other)
        wrong_total = copy.deepcopy(self.provenance)
        wrong_total['inputs'][0]['nuclei'] += 1
        with self.assertRaisesRegex(ValueError, 'the object holds'):
            self.export('b', provenance=wrong_total)
        self.assertFalse((self.root / 'a').exists() and any((self.root / 'a').iterdir()))

    def test_refuses_a_population_mismatch_with_meta_js(self):
        meta = copy.deepcopy(META)
        meta['populations'].append('e99')
        meta['labels']['e99'], meta['types']['e99'] = 'e99 (NEW)', 'Glutamatergic'
        path = self.root / 'meta-extra.js'
        path.write_bytes(meta_js(meta))
        pinned = copy.deepcopy(self.provenance)
        pinned['registry']['sha256'] = hashlib.sha256(path.read_bytes()).hexdigest()
        with self.assertRaisesRegex(ValueError, 'meta.js populations are not the aggregated ones: e99'):
            self.export('a', provenance=pinned, meta=path)
        renamed = self.root / 'renamed'
        write_aggregates(renamed, populations=['e9', 'i23', 'e28', 'Ast1'])
        with self.assertRaisesRegex(ValueError, 'populations differ from provenance.json'):
            self.export('b', aggregates=renamed)

    def test_refuses_an_unpinned_meta_js_or_feature_list(self):
        self.meta.write_bytes(self.meta_bytes + b'\n')
        with self.assertRaisesRegex(ValueError, 'does not match the pin'):
            self.export('a')
        self.meta.write_bytes(self.meta_bytes)
        other = self.root / 'other'
        write_aggregates(other, features=['POMC', 'AGRP', 'AR', 'IL-5R alpha', 'T'])
        with self.assertRaisesRegex(ValueError, 'pinned feature list'):
            self.export('b', aggregates=other)

    def test_refuses_detected_nuclei_beyond_the_population(self):
        DETECTED['HCA_Macaque001_S001'][0][1] = 7
        try:
            other = self.root / 'other'
            write_aggregates(other)
        finally:
            DETECTED['HCA_Macaque001_S001'][0][1] = 3
        with self.assertRaisesRegex(ValueError, 'detected nuclei must be 0..nuclei'):
            self.export('a', aggregates=other)

    def test_pin_text_round_trips_and_keeps_rows_on_one_line(self):
        value = {'a': [{'id': 'e9', 'nuclei': [1, 2]}, {'id': 'i23', 'nuclei': [3, 4]}], 'b': {}, 'c': 'x'}
        text = json_text(value)
        self.assertEqual(json.loads(text), value)
        self.assertIn('    {"id": "e9", "nuclei": [1, 2]},\n', text)
        self.assertTrue(text.endswith('}\n'))


if __name__ == '__main__':
    unittest.main()
