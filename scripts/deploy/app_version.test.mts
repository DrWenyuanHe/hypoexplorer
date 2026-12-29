import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appVersion, hasUnreleasedChanges, readVersionFiles, versionAlreadyLive, versionMismatches } from './app_version.mjs';

const files = {
  packageJson: '{"version":"1.2.0"}', version: '1.2.0.0\n', citation: 'cff-version: 1.2.0\nversion: 1.2.0\n',
  changelog: '# Changelog\n\n## Unreleased\n\n## [1.2.0.0] - 2026-01-02\n\n- A change.\n\n## [1.1.0.0] - 2026-01-01\n',
};

test('this checkout states one version everywhere', () => {
  assert.deepEqual(versionMismatches(readVersionFiles(process.cwd())), []);
});

test('names each file that states another version', () => {
  assert.equal(appVersion(files), '1.2.0');
  assert.deepEqual(versionMismatches(files), []);
  const raised = versionMismatches({ ...files, packageJson: '{"version":"1.3.0"}' });
  assert.deepEqual(raised.map(problem => problem.split(' says ')[0]), ['VERSION', 'CITATION.cff', 'The newest release in CHANGELOG.md']);
  // 1.2.0 is not 1.2.01, and the citation format's own version is not the app's.
  assert.equal(versionMismatches({ ...files, version: '1.2.01' }).length, 1);
  assert.match(versionMismatches({ ...files, citation: 'cff-version: 1.2.0\n' })[0], /no version/);
});

test('finds changes left under Unreleased', () => {
  assert.equal(hasUnreleasedChanges(files.changelog), false);
  assert.equal(hasUnreleasedChanges(files.changelog.replace('## Unreleased\n', '## Unreleased\n\n- New.\n')), true);
  assert.equal(hasUnreleasedChanges('## Unreleased\n- New.\n'), true);
  assert.equal(hasUnreleasedChanges('## [1.2.0.0] - 2026-01-02\n- Old.\n'), false);
});

test('allows deploying the same commit again, and refuses another one under the same version', () => {
  const live = { appVersion: '1.2.0', codeCommit: 'a' };
  assert.equal(versionAlreadyLive(live, '1.2.0', 'a'), false);
  assert.equal(versionAlreadyLive(live, '1.2.0', 'b'), true);
  assert.equal(versionAlreadyLive(live, '1.3.0', 'b'), false);
  assert.equal(versionAlreadyLive({ appVersion: '1.2.0', codeCommit: null }, '1.2.0', 'b'), true);
});
