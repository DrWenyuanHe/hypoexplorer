"""Tests for c25_children.py on a synthetic H5AD that keeps the atlas's obs layout.

Only the categorical obs columns C25_named and C66_named are written; the script never
reads the expression matrix. Run with: pnpm run test:hypomap-build
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import tempfile
import unittest

import h5py
import numpy as np

from c25_children import DATA, LICENCE, NO_C66, OUT, children, document, from_atlas, render, verify_atlas
from export_atlas import NO_C25

# Two C25 types and their C66 children; one cell has no C25 label ('NA') and one no C66 label.
C25 = ['C25-2: GLU-2'] * 5 + ['C25-10: GABA-2'] * 4 + ['NA', 'C25-2: GLU-2']
C66 = ['C66-3: Sim1.GLU-2'] * 2 + ['C66-4: Nr5a1.GLU-2'] * 3 + ['C66-29: Vipr2.GABA-2'] * 4 + ['', 'NA']


def write_categorical(group, name, values):
    categories = sorted(set(values))
    column = group.create_group(name)
    column.create_dataset('categories', data=np.array(categories, dtype=object), dtype=h5py.string_dtype())
    column.create_dataset('codes', data=np.array([categories.index(v) for v in values], dtype=np.int8))


def write_atlas(root: Path, c25=C25, c66=C66) -> tuple[Path, dict]:
    atlas = root / 'atlas.h5ad'
    with h5py.File(atlas, 'w') as f:
        obs = f.create_group('obs')
        write_categorical(obs, 'C25_named', c25)
        write_categorical(obs, 'C66_named', c66)
    data = atlas.read_bytes()
    pin = {'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest(), 'datasetVersion': 'test-version', 'cells': len(c25)}
    return atlas, pin


class C25ChildrenTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_lists_each_types_children_most_cells_first(self):
        atlas, pin = write_atlas(self.root)
        result = from_atlas(atlas, pin)
        self.assertEqual(result['c25'], {
            'C25-2: GLU-2': [['C66-4: Nr5a1.GLU-2', 3], ['C66-3: Sim1.GLU-2', 2], [NO_C66, 1]],
            'C25-10: GABA-2': [['C66-29: Vipr2.GABA-2', 4]],
            NO_C25: [[NO_C66, 1]],
        })
        self.assertEqual(result['source'], {'datasetVersion': 'test-version', 'sha256': pin['sha256']})
        self.assertEqual(result['licence'], LICENCE)
        self.assertIn('doi:10.1038/s42255-022-00657-y', result['attribution'])
        # Every cell is counted once.
        self.assertEqual(sum(cells for entries in result['c25'].values() for _, cells in entries), len(C25))

    def test_breaks_ties_in_cluster_order(self):
        result = children(np.array(['C25-1: A'] * 4, dtype=object),
                          np.array(['C66-10: B', 'C66-2: C', 'C66-10: B', 'C66-2: C'], dtype=object))
        self.assertEqual(result, {'C25-1: A': [['C66-2: C', 2], ['C66-10: B', 2]]})

    def test_refuses_a_c66_label_that_spans_two_c25_labels(self):
        spanning = ['C66-3: Sim1.GLU-2'] * 9 + C66[9:]
        atlas, pin = write_atlas(self.root, c66=spanning)
        with self.assertRaisesRegex(ValueError, r'C66-3: Sim1\.GLU-2: expected one C25 label'):
            from_atlas(atlas, pin)

    def test_refuses_an_atlas_that_differs_from_the_pin(self):
        atlas, pin = write_atlas(self.root)
        with self.assertRaisesRegex(SystemExit, 'does not match the pin'):
            verify_atlas(atlas, {**pin, 'sha256': '0' * 64})
        with self.assertRaisesRegex(SystemExit, 'bytes, expected'):
            verify_atlas(atlas, {**pin, 'bytes': pin['bytes'] + 1})
        with self.assertRaisesRegex(SystemExit, 'is missing'):
            verify_atlas(self.root / 'absent.h5ad', pin)
        with self.assertRaisesRegex(SystemExit, 'cells, expected'):
            from_atlas(atlas, {**pin, 'cells': len(C25) + 1})

    def test_renders_sorted_lf_json_with_one_pair_per_line(self):
        text = render(document({'C25-2: GLU-2': [['C66-4: Nr5a1.GLU-2', 3]], 'C25-10: GABA-2': [['C66-29: "x"', 4]]},
                               {'datasetVersion': 'v', 'sha256': 'abc'}))
        self.assertTrue(text.endswith('}\n'))
        self.assertNotIn('\r', text)
        self.assertIn('  "c25": {\n    "C25-10: GABA-2": [\n      ["C66-29: \\"x\\"", 4]\n    ],', text)
        self.assertEqual(list(json.loads(text)), ['attribution', 'c25', 'licence', 'source'])
        self.assertEqual(list(json.loads(text)['c25']), ['C25-10: GABA-2', 'C25-2: GLU-2'])


# The committed file is checked against the H5AD itself only by `c25_children.py --check`, which
# needs the 3.8 GB atlas. These checks need neither it nor the installed release, so CI fails when
# the pin in data/hypomap/provenance.json moves and the file is not regenerated from the new atlas.
# The file is an explorer file read here through fs; the analysis cut does not carry it.
@unittest.skipUnless(OUT.is_file(), f'{OUT.name} is not in this checkout')
class CommittedChildrenTest(unittest.TestCase):
    def setUp(self):
        self.text = OUT.read_bytes().decode('utf-8')
        self.committed = json.loads(self.text)
        self.pin = json.loads((DATA / 'provenance.json').read_text(encoding='utf-8'))['atlas']

    def test_names_the_pinned_atlas(self):
        self.assertEqual(self.committed['source'], {'datasetVersion': self.pin['datasetVersion'], 'sha256': self.pin['sha256']})
        self.assertEqual(self.committed['licence'], LICENCE)

    def test_counts_every_pinned_cell_once(self):
        pairs = [pair for entries in self.committed['c25'].values() for pair in entries]
        self.assertEqual(sum(cells for _, cells in pairs), self.pin['cells'])
        labels = [label for label, _ in pairs if label != NO_C66]
        self.assertEqual(len(labels), len(set(labels)), 'a C66 label sits under two C25 types')

    def test_is_the_bytes_the_script_writes(self):
        self.assertEqual(render(self.committed), self.text)


if __name__ == '__main__':
    unittest.main()
