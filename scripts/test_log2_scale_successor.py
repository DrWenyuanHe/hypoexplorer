"""Tamper and scope tests of the 2026-12-22 log2-scale successor reader."""
import gzip
from pathlib import Path
import unittest
from unittest.mock import patch

import historical_evidence as evidence
import supersession_fixture as fixture

TRACK = 'public/datasets/mouse_scn_hfd_gse157077/track_scn.js'
SERIES = 'public/datasets/mouse_scn_hfd_gse157077/timeseries_scn.js'
PRODUCER = 'scripts/build_normalized_bundles.mts'
VERIFIER = f'{evidence.LOG2_SCALE_DIR}/verify.py'
VERIFICATION = f'{evidence.LOG2_SCALE_DIR}/verification.json'
CURRENT = b'corrected bundle\n'


class Log2ScaleSuccessorTests(unittest.TestCase):
    def setUp(self):
        # Synthetic miniature lineage; these bytes are not scientific evidence.
        with patch.object(fixture, 'OUTPUT', TRACK):
            self.repo = fixture.SupersessionRepo()
        self.addCleanup(self.repo.cleanup)
        self.root: Path = self.repo.root
        for path, data in [(TRACK, CURRENT), (PRODUCER, b'// producer\n'), (VERIFIER, b'# verifier\n')]:
            self.repo.write(path, data)
        self.archive = f'{evidence.LOG2_SCALE_DIR}/preserved/{fixture.sha(fixture.NEW)}.gz'
        self.repo.write(self.archive, gzip.compress(fixture.NEW, mtime=0))
        pins = dict(path=TRACK, priorSha256=fixture.sha(fixture.NEW), newSha256=fixture.sha(CURRENT))
        self.proof = dict(status='PASS', verifier=self.pin(VERIFIER), files=[dict(pins, currentValuesEqualExpressionFile=True,
            priorValuesEqualSecondLog=True, allOtherFieldsIdentical=True)])
        self.document = dict(schemaVersion=1, state='finalized', producers=[self.pin(PRODUCER)],
            predecessorManifest=dict(path=evidence.SUPERSESSION_MANIFEST, sha256=self.repo.manifest_sha),
            records=[dict(pins, priorBytes=len(fixture.NEW), newBytes=len(CURRENT))])
        self.sha = patch.object(evidence, 'LOG2_SCALE_SUCCESSOR_SHA', None)
        self.sha.start()
        self.addCleanup(self.sha.stop)
        self.finalize()

    def pin(self, path):
        return dict(path=path, sha256=fixture.sha((self.root / path).read_bytes()))

    def finalize(self):
        self.repo.write(VERIFICATION, fixture.dumps(self.proof))
        self.document['verification'] = self.pin(VERIFICATION)
        body = fixture.dumps(self.document)
        self.repo.write(evidence.LOG2_SCALE_SUCCESSOR, body)
        evidence.LOG2_SCALE_SUCCESSOR_SHA = fixture.sha(body)

    def read(self, pin=fixture.sha(fixture.NEW)):
        state = evidence.Supersession(self.root, self.repo.manifest_sha)
        self.addCleanup(state.close)
        return state.read(TRACK, pin)

    def test_corrected_track_serves_both_earlier_versions(self):
        self.assertEqual(self.read(), fixture.NEW)
        self.assertEqual(self.read(fixture.sha(fixture.OLD)), fixture.OLD)

    def test_other_paths_are_not_authorized(self):
        for path in (SERIES, fixture.OTHER):
            self.assertIsNone(evidence.read_log2_scale_predecessor(self.root, path, b'', 'unrelated', self.repo.manifest_sha))

    def test_changed_bytes_are_rejected(self):
        for path, message in [(TRACK, 'not the log2-scale successor'), (PRODUCER, 'dependency changed'), (VERIFIER, 'dependency changed'),
                              (VERIFICATION, 'dependency changed'), (evidence.LOG2_SCALE_SUCCESSOR, 'manifest changed')]:
            kept = (self.root / path).read_bytes()
            self.repo.write(path, kept + b' ')
            with self.subTest(path=path), self.assertRaisesRegex(AssertionError, message):
                self.read()
            self.repo.write(path, kept)
        self.repo.write(self.archive, gzip.compress(b'wrong'))
        with self.assertRaisesRegex(AssertionError, 'predecessor changed'):
            self.read()

    def test_rehashed_failed_verification_is_rejected(self):
        for key in ('currentValuesEqualExpressionFile', 'priorValuesEqualSecondLog', 'allOtherFieldsIdentical'):
            self.proof['files'][0][key] = False
            self.finalize()
            with self.subTest(field=key), self.assertRaisesRegex(AssertionError, 'verification did not pass'):
                self.read()
            self.proof['files'][0][key] = True


if __name__ == '__main__':
    unittest.main()
