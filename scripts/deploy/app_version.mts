// The version visitors see (the badge in the header) is typed by hand in package.json, and nothing used to
// ask for it: every deploy from 26 September to 26 December 2026 said v0.15.0. `deploy:cf` runs this first.
//
// It stops when the four places that state the version disagree, when CHANGELOG.md still lists changes as
// unreleased, or when hypoexplorer.com already runs this version built from another commit.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isEntryPoint } from '../lib/entryPoint.mjs';

const SITE = 'https://hypoexplorer.com';

export interface VersionFiles { packageJson: string; version: string; citation: string; changelog: string }

export function readVersionFiles(root: string): VersionFiles {
  const read = (file: string) => readFileSync(resolve(root, file), 'utf8').replace(/\r\n/g, '\n');
  return { packageJson: read('package.json'), version: read('VERSION'), citation: read('CITATION.cff'), changelog: read('CHANGELOG.md') };
}

export const appVersion = (files: VersionFiles): string => JSON.parse(files.packageJson).version;

/** Where VERSION, CITATION.cff and the newest release in CHANGELOG.md differ from package.json. */
export function versionMismatches(files: VersionFiles): string[] {
  const version = appVersion(files);
  const stated: [string, string | undefined][] = [
    ['VERSION', files.version.trim()],
    ['CITATION.cff', files.citation.match(/^version: (\S+)$/m)?.[1]],
    ['The newest release in CHANGELOG.md', files.changelog.match(/^## \[([\d.]+)\] - \d{4}-\d\d-\d\d$/m)?.[1]],
  ];
  // VERSION and CHANGELOG.md carry a fourth number: 0.16.0 is 0.16.0.0 there.
  return stated.filter(([, value]) => value !== version && !value?.startsWith(`${version}.`))
    .map(([where, value]) => `${where} says ${value ?? 'no version'}, package.json says ${version}`);
}

export function hasUnreleasedChanges(changelog: string): boolean {
  const start = changelog.search(/^## Unreleased$/m);
  if (start < 0) return false;
  const body = changelog.slice(start).split('\n').slice(1);
  const end = body.findIndex(line => line.startsWith('## '));
  return body.slice(0, end < 0 ? undefined : end).some(line => line.trim() !== '');
}

/** True when the site already shows this version for a build of another commit. */
export function versionAlreadyLive(live: { appVersion?: string; codeCommit?: string | null }, version: string, commit: string): boolean {
  return live.appVersion === version && live.codeCommit !== commit;
}

async function main(): Promise<void> {
  const root = process.cwd();
  const files = readVersionFiles(root);
  const version = appVersion(files);
  const problems = versionMismatches(files);
  if (hasUnreleasedChanges(files.changelog)) problems.push('CHANGELOG.md lists changes under "Unreleased"; move them under a new version');
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
  try {
    const response = await fetch(`${SITE}/release.json`, {
      cache: 'no-store', signal: AbortSignal.timeout(20_000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; hypoexplorer-verify-deploy)' },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const live = await response.json();
    if (versionAlreadyLive(live, version, commit)) {
      problems.push(`${SITE} already runs v${version}, built from ${String(live.codeCommit).slice(0, 7)}`);
    }
  } catch (error) {
    // A deploy may be what brings the site back, so an unreachable site does not stop it.
    console.warn(`Could not read the live version (${(error as Error).message}); not compared.`);
  }
  if (problems.length > 0) {
    console.error(`Not ready to deploy v${version}:\n  ${problems.join('\n  ')}\n` +
      'Raise the version in package.json, VERSION, CITATION.cff and CHANGELOG.md (docs/DEVELOPMENT.md, "Deploying").');
    process.exitCode = 1;
    return;
  }
  console.log(`Version v${version} is new on ${SITE}, or is the build already there.`);
}

if (isEntryPoint(import.meta.url)) await main();
