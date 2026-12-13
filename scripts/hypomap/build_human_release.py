"""Rebuild the pinned human HYPOMAP snRNA-seq release from data/hypomap/human/provenance.json.

    python scripts/hypomap/build_human_release.py --atlas <human h5ad> [--out data/hypomap/build] [--pin]

Verifies the CELLxGENE H5AD against its pinned size and SHA-256, runs
export_human_atlas.py with the release's pinned shard size and timestamp, packages the
browser files and compares the archive and manifest with the pins in
data/hypomap/human/provenance.json and hypomap-human-release.json. Exits non-zero on any
mismatch. Writes only under the output directory, which must not already hold this tag.
Runbook: data/hypomap/human/README.md.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import platform
import sys
import zlib

import h5py
import numpy as np
import pandas as pd
import scipy

from export_human_atlas import build
from package_release import package

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'data' / 'hypomap'
PINS = DATA / 'human' / 'provenance.json'
APP_PIN = ROOT / 'hypomap-human-release.json'


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(16 * 1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def runtime() -> dict:
    """The runtime whose bytes the release pins: compressed bytes depend on zlib, sums on NumPy and SciPy."""
    return {'python': platform.python_version(), 'zlib': zlib.ZLIB_RUNTIME_VERSION, 'numpy': np.__version__,
            'scipy': scipy.__version__, 'pandas': pd.__version__, 'h5py': h5py.__version__}


def verify(entry: dict, path: Path) -> Path:
    if not path.is_file():
        raise SystemExit(f'atlas: {path} is missing; see data/hypomap/human/README.md for where it comes from')
    size = path.stat().st_size
    if size != entry['bytes']:
        raise SystemExit(f'atlas: {path.name} is {size:,} bytes, expected {entry["bytes"]:,}')
    actual = digest(path)
    if actual != entry['sha256']:
        raise SystemExit(f'atlas: {path.name} SHA-256 {actual} does not match the pin {entry["sha256"]}')
    print(f'verified atlas: {path.name}', flush=True)
    return path


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--out', type=Path, default=DATA / 'build')
    parser.add_argument('--atlas', type=Path, help='An existing copy of the pinned H5AD (still verified against the pin); '
                                                   'default data/hypomap/<atlas.file> from provenance.json')
    parser.add_argument('--pin', action='store_true',
                        help='Cut a new release: after building, write its archive and manifest SHA-256 and the runtime '
                             'into provenance.json and hypomap-human-release.json (set the new tag and generatedAt first)')
    args = parser.parse_args()
    pins = json.loads(PINS.read_text(encoding='utf-8'))
    release = pins['release']
    app_pin = json.loads(APP_PIN.read_text(encoding='utf-8'))
    for key in ('tag', 'archive') if args.pin else ('tag', 'archive', 'archiveSha256', 'manifestSha256'):
        if app_pin[key] != release[key]:
            raise SystemExit(f'hypomap-human-release.json {key} differs from data/hypomap/human/provenance.json')
    if release['generatedAt'] != f'{release["tag"].removeprefix("hypomap-human-")}T00:00:00+00:00':
        raise SystemExit('release.generatedAt must be the tag date at 00:00:00+00:00')
    current = runtime()
    if not args.pin and release.get('runtime') != current:
        print(f'warning: this runtime {current} differs from the pinned {release.get("runtime")}; '
              'compressed bytes or rounded sums may differ', flush=True)

    atlas = verify(pins['atlas'], args.atlas or DATA / pins['atlas']['file'])
    target = args.out / release['tag']
    export_dir = target / 'export'
    if target.exists():
        raise SystemExit(f'{target} already exists; choose another --out')
    build(atlas, export_dir, generated_at=release['generatedAt'], shard_size=release['shardSize'],
          source_sha256=pins['atlas']['sha256'], log=lambda message: print(message, flush=True))
    archive = target / release['archive']
    package(export_dir, archive)

    results = {'manifestSha256': digest(export_dir / 'manifest.json'), 'archiveSha256': digest(archive)}
    if args.pin:
        release.update(results)
        release['runtime'] = current
        app_pin.update(results)
        for path, value in ((PINS, pins), (APP_PIN, app_pin)):
            path.write_bytes((json.dumps(value, indent=2, ensure_ascii=False) + '\n').encode('utf-8'))
        print(f'pinned {release["tag"]} in {PINS.name} and {APP_PIN.name}')
    for key, actual in results.items():
        print(f'{key}: {actual} ({"matches the pin" if actual == release[key] else "DIFFERS from the pin " + release[key]})')
    manifest = json.loads((export_dir / 'manifest.json').read_text(encoding='utf-8'))
    print(f'{manifest["gene_count"]:,} genes in {len(manifest["files"]) - 2} shards of {manifest["shard_size"]}; '
          f'{manifest["compressed_payload_bytes"]:,} compressed bytes; archive {archive.stat().st_size:,} bytes')
    print(f'export: {export_dir}\narchive: {archive}')
    if any(actual != release[key] for key, actual in results.items()):
        sys.exit(1)


if __name__ == '__main__':
    main()
