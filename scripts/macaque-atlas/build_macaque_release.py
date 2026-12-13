"""Rebuild the pinned macaque single-nucleus atlas release from data/macaque-atlas/provenance.json.

    python scripts/macaque-atlas/build_macaque_release.py [--aggregates DIR] [--out DIR] [--pin]

Reads the aggregates scripts/macaque-atlas/aggregate_atlas.R wrote (default
data/macaque-atlas/build/<tag>/aggregates/), checks that they were made from the pinned
objects and that their content matches the pinned SHA-256, runs export_macaque_atlas.py
with the release's pinned shard size and timestamp (it checks the HGNC aliases
data/nomenclature/nomenclature.tsv gives against their pin), packages the browser files
with scripts/hypomap/package_release.py and compares the archive and manifest with the
pins in provenance.json and macaque-atlas-release.json. Exits non-zero on any mismatch. Writes only
under the output directory (default data/macaque-atlas/build/<tag>/release/), whose export
and archive must not exist yet. Runbook: data/macaque-atlas/README.md.

--pin cuts a new release: set the new tag and generatedAt in both pin files first; it then
records the aggregates' content SHA-256, the alias map's count and SHA-256, the Python
runtime and the archive and manifest SHA-256.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import platform
import sys
import zlib

import numpy
import pandas

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts' / 'hypomap'))
from package_release import package  # noqa: E402

from export_macaque_atlas import aggregate_files, content_sha256, export, file_sha256  # noqa: E402

DATA = ROOT / 'data' / 'macaque-atlas'
INLINE_WIDTH = 200


def json_text(value) -> str:
    """Two-space JSON in which a list of plain values, or a short object of them, stays on one line."""
    def flat(item) -> bool:
        return not isinstance(item, (dict, list)) or (isinstance(item, list) and all(not isinstance(x, (dict, list)) for x in item))

    def render(item, level: int) -> str:
        pad, inner = '  ' * level, '  ' * (level + 1)
        if isinstance(item, list) and item and not all(flat(x) and not isinstance(x, list) for x in item):
            return '[\n' + ',\n'.join(inner + render(x, level + 1) for x in item) + '\n' + pad + ']'
        if isinstance(item, dict) and item:
            inline = json.dumps(item, ensure_ascii=False)
            if all(flat(x) for x in item.values()) and len(inline) + len(inner) <= INLINE_WIDTH:
                return inline
            return '{\n' + ',\n'.join(f'{inner}{json.dumps(k, ensure_ascii=False)}: {render(v, level + 1)}'
                                      for k, v in item.items()) + '\n' + pad + '}'
        return json.dumps(item, ensure_ascii=False)

    return render(value, 0) + '\n'


def runtime() -> dict:
    return {'python': platform.python_version(), 'zlib': zlib.ZLIB_RUNTIME_VERSION,
            'numpy': numpy.__version__, 'pandas': pandas.__version__}


def read_kv(path: Path) -> dict:
    lines = path.read_text(encoding='utf-8').splitlines()
    if not lines or lines[0] != 'key\tvalue':
        raise SystemExit(f'{path.name} is not a key/value table')
    return dict(line.split('\t', 1) for line in lines[1:])


def check_aggregates(directory: Path, provenance: dict, pin: bool) -> dict:
    """The aggregates' content SHA-256; they must come from the pinned objects and, unless pinning, match the pins."""
    record = directory / 'AGGREGATE_provenance.tsv'
    if not record.is_file():
        raise SystemExit(f'{directory} holds no aggregates: run scripts/macaque-atlas/aggregate_atlas.R first')
    written = read_kv(record)
    for entry in provenance['inputs']:
        if written.get(f"input_sha256_{entry['file']}") != entry['sha256']:
            raise SystemExit(f"The aggregates were not made from the pinned {entry['file']}")
    names = [name for entry in provenance['inputs'] for name in aggregate_files(entry['animal']).values()]
    outputs = {name: content_sha256(directory / name) for name in names}
    for name, sha in outputs.items():
        if written.get(f'output_content_sha256_{name}') != sha:
            raise SystemExit(f'{name} differs from what aggregate_atlas.R recorded for it')
    if not pin and outputs != provenance['aggregation']['outputs']:
        raise SystemExit('The aggregates differ from the content SHA-256 pinned in provenance.json')
    print(f'verified {len(outputs)} aggregate files', flush=True)
    return outputs


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--aggregates', type=Path, help='default data/macaque-atlas/build/<tag>/aggregates')
    parser.add_argument('--out', type=Path, help='default data/macaque-atlas/build/<tag>/release')
    parser.add_argument('--pin', action='store_true',
                        help='Cut a new release: write the aggregates, aliases, runtime, archive and manifest SHA-256 into '
                             'provenance.json and macaque-atlas-release.json (set the new tag and generatedAt first)')
    args = parser.parse_args()
    pins_path, app_path = DATA / 'provenance.json', ROOT / 'macaque-atlas-release.json'
    pins = json.loads(pins_path.read_text(encoding='utf-8'))
    release = pins['release']
    app_pin = json.loads(app_path.read_text(encoding='utf-8'))
    for key in ('tag', 'archive') if args.pin else ('tag', 'archive', 'archiveSha256', 'manifestSha256'):
        if app_pin[key] != release[key]:
            raise SystemExit(f'macaque-atlas-release.json {key} differs from data/macaque-atlas/provenance.json')
    if not args.pin and runtime() != release['runtime']:
        raise SystemExit(f'This Python runtime {runtime()} is not the pinned {release["runtime"]}; the bytes would differ')

    build = DATA / 'build' / release['tag']
    aggregates = args.aggregates or build / 'aggregates'
    target = args.out or build / 'release'
    outputs = check_aggregates(aggregates, pins, args.pin)
    if args.pin:
        pins['aggregation']['outputs'] = outputs
    export_dir, archive = target / 'export', target / release['archive']
    if archive.exists():
        raise SystemExit(f'{archive} already exists; choose another --out')
    export(aggregates, export_dir, provenance=pins, generated_at=release['generatedAt'], shard_size=release['shardSize'],
           pin_aliases=args.pin)
    package(export_dir, archive)

    results = {'manifestSha256': file_sha256(export_dir / 'manifest.json'), 'archiveSha256': file_sha256(archive)}
    if args.pin:
        release.update(results, runtime=runtime())
        app_pin.update(results)
        pins_path.write_bytes(json_text(pins).encode('utf-8'))
        app_path.write_bytes((json.dumps(app_pin, indent=2) + '\n').encode('utf-8'))
        print(f'pinned {release["tag"]} in {pins_path.name} and {app_path.name}')
    for key, actual in results.items():
        print(f'{key}: {actual} ({"matches the pin" if actual == release[key] else "DIFFERS from the pin " + release[key]})')
    print(f'export: {export_dir}\narchive: {archive}')
    if any(actual != release[key] for key, actual in results.items()):
        sys.exit(1)


if __name__ == '__main__':
    main()
