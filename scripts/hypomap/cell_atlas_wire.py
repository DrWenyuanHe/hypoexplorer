"""Write a schema-3 single-cell atlas release: the wire src/search/singlecell/cellWire.ts reads.

The human HYPOMAP snRNA-seq and macaque nuclei builders aggregate their own inputs, then
call write_release() with per-unit (donor, animal), per-group (cell type, population)
detected cells and log sums for every feature. The release is byte-reproducible for the
same inputs and generated_at, and passes package_release.package unchanged:

    manifest.json          {atlas, schema_version: 3, generated_at, gene_count, shard_size, files,
                            compressed_payload_bytes, metric_contract, source_sha256}
    metadata.json.gz       {atlas, cohort, cell_noun, atlas_cells, level, units, groups, eligible, extra}
    search-index.json.gz   {genes: [[id, symbol, name]], current_symbols, aliases, outside_export_candidates}
    genes-NNNN.json.gz     [[position, [[positives per group], [log sums per group]] | null per unit]]

Metric contract (shared with the mouse HypoMap export): a cell is detected when its raw count
is at least 1; its value is ln(1 + 10000 * count / cell total), the cell total being the sum
of that cell's stored raw counts; a log sum adds the values of the detected cells. A unit
that lacks the feature is null, never zero.

This module is self-contained: gzip_bytes, write_json and write_text are byte-identical
copies of the scripts/hypomap/export_atlas.py helpers (test_cell_atlas_wire.py checks the
gzip bytes), so a builder can import it from any directory without importing the mouse
exporter.
"""
from __future__ import annotations

import gzip
import hashlib
import io
import json
import math
import numbers
from pathlib import Path

SCHEMA_VERSION = 3
ATLASES = frozenset({'hypomap-human', 'macaque-atlas'})
CELL_NOUNS = frozenset({'cells', 'nuclei'})
METADATA_KEYS = frozenset({'atlas', 'cohort', 'cell_noun', 'atlas_cells', 'level', 'units', 'groups', 'eligible', 'extra'})
UNIT_KEYS = ('id', 'label', 'group')
GROUP_KEYS = ('key', 'code', 'name', 'parent')
MAX_SHARDS = 10_000


def gzip_bytes(payload: bytes, compresslevel: int) -> bytes:
    """Gzip with a fixed header (no name, mtime 0, OS 255) on every platform.

    gzip.compress(mtime=0) delegates to zlib on Python 3.11-3.12, which writes the build
    platform's OS byte (0x0a on Windows, 0x03 on Linux) and so changes every checksum.
    """
    buffer = io.BytesIO()
    with gzip.GzipFile(filename='', mode='wb', fileobj=buffer, compresslevel=compresslevel, mtime=0) as stream:
        stream.write(payload)
    return buffer.getvalue()


def write_text(path, text):
    """UTF-8 with LF line endings; Path.write_text would write CRLF on Windows."""
    path.write_bytes(text.encode('utf-8'))


def write_json(root, name, value, compresslevel=9):
    payload = json.dumps(value, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode()
    compressed = gzip_bytes(payload, compresslevel)
    (root / name).write_bytes(compressed)
    return {'path': name, 'bytes': len(compressed), 'uncompressed_bytes': len(payload),
            'sha256': hashlib.sha256(compressed).hexdigest()}


def _is_count(value) -> bool:
    return isinstance(value, numbers.Integral) and not isinstance(value, bool) and value >= 0


def _key_text(value, what: str) -> str:
    """A searchable id or symbol: ASCII (so Python's lower() equals JavaScript's toLowerCase()),
    non-empty and without surrounding space (the client trims what a reader types)."""
    if not isinstance(value, str) or not value or value != value.strip() or not value.isascii():
        raise ValueError(f'{what} must be a non-empty ASCII string without surrounding space: {value!r}')
    return value


def search_index(genes, aliases=None) -> dict:
    """The search index over `genes` ([id, symbol, name] in feature order).

    Each feature is found by its lower-cased symbol and its lower-cased id; a key two
    features share lists both positions, which the client reports as ambiguous.
    """
    rows, current = [], {}
    for position, gene in enumerate(genes):
        if len(gene) != 3:
            raise ValueError(f'Gene {position} must be [id, symbol, name]')
        gene_id = _key_text(gene[0], f'Gene {position} id')
        symbol = _key_text(gene[1], f'Gene {position} symbol')
        name = gene[2]
        if not isinstance(name, str):
            raise ValueError(f'Gene {position} name must be a string')
        rows.append([gene_id, symbol, name])
        for key in dict.fromkeys((symbol.lower(), gene_id.lower())):
            current.setdefault(key, []).append(position)
    aliases = aliases or {}
    for key, positions in aliases.items():
        if _key_text(key, 'Alias key') != key.lower():
            raise ValueError(f'Alias key must be lower case: {key!r}')
        if not positions or any(not _is_count(i) or i >= len(rows) for i in positions):
            raise ValueError(f'Alias {key!r} names no valid position')
    return {'genes': rows, 'current_symbols': {key: sorted(positions) for key, positions in current.items()},
            'aliases': {key: sorted(int(i) for i in positions) for key, positions in aliases.items()},
            'outside_export_candidates': {}}


def _check_metadata(metadata) -> tuple[int, int]:
    if not isinstance(metadata, dict) or set(metadata) != METADATA_KEYS:
        raise ValueError(f'Metadata must have exactly the keys {sorted(METADATA_KEYS)}')
    if metadata['atlas'] not in ATLASES:
        raise ValueError(f"Unknown atlas: {metadata['atlas']!r}")
    if not isinstance(metadata['cohort'], str) or not metadata['cohort']:
        raise ValueError('Metadata cohort must be a non-empty string')
    if metadata['cell_noun'] not in CELL_NOUNS:
        raise ValueError(f"cell_noun must be one of {sorted(CELL_NOUNS)}")
    if not _is_count(metadata['atlas_cells']):
        raise ValueError('atlas_cells must be a non-negative integer')
    if not isinstance(metadata['level'], str) or not metadata['level']:
        raise ValueError('Metadata level must be a non-empty string')
    if not isinstance(metadata['extra'], dict):
        raise ValueError('Metadata extra must be a dict')
    units, groups = metadata['units'], metadata['groups']
    for what, items, keys in (('unit', units, UNIT_KEYS), ('group', groups, GROUP_KEYS)):
        if not isinstance(items, list) or not items:
            raise ValueError(f'Metadata must list at least one {what}')
        for item in items:
            if not isinstance(item, dict) or any(key not in item for key in keys):
                raise ValueError(f'Each {what} needs {", ".join(keys)}')
            if any(not isinstance(item[key], str) or not item[key] for key in keys[:2]):
                raise ValueError(f'A {what} {keys[0]} and {keys[1]} must be non-empty strings')
    if any(not isinstance(group['name'], str) for group in groups):
        raise ValueError('A group name must be a string')
    if any(unit['group'] is not None and not isinstance(unit['group'], str) for unit in units):
        raise ValueError('A unit group must be a string or null')
    if any(group['parent'] is not None and not isinstance(group['parent'], str) for group in groups):
        raise ValueError('A group parent must be a string or null')
    if len({unit['id'] for unit in units}) != len(units):
        raise ValueError('Unit ids must be unique')
    if len({group['key'] for group in groups}) != len(groups):
        raise ValueError('Group keys must be unique')
    eligible = metadata['eligible']
    if not isinstance(eligible, list) or len(eligible) != len(units) or any(
            not isinstance(row, list) or len(row) != len(groups) or not all(_is_count(n) for n in row) for row in eligible):
        raise ValueError('eligible must be units x groups of non-negative integers')
    return len(units), len(groups)


def _log_sum(value, decimals: int):
    rounded = round(float(value), decimals)
    return 0 if rounded == 0 else rounded


def _record(entry, position: int, units: int, groups: int, eligible, decimals: int):
    if not isinstance(entry, (list, tuple)) or len(entry) != 2 or entry[0] != position:
        raise ValueError(f'Records must arrive in position order as [position, units]; expected {position}')
    per_unit = entry[1]
    if not isinstance(per_unit, (list, tuple)) or len(per_unit) != units:
        raise ValueError(f'Record {position} must hold one entry per unit')
    out = []
    for u, pair in enumerate(per_unit):
        if pair is None:
            out.append(None)
            continue
        if not isinstance(pair, (list, tuple)) or len(pair) != 2:
            raise ValueError(f'Record {position}, unit {u}: expected [positives, log sums] or null')
        positives, sums = list(pair[0]), list(pair[1])
        if len(positives) != groups or len(sums) != groups:
            raise ValueError(f'Record {position}, unit {u}: expected {groups} groups')
        for g, (p, s) in enumerate(zip(positives, sums)):
            if not _is_count(p) or p > eligible[u][g]:
                raise ValueError(f'Record {position}, unit {u}, group {g}: detected cells must be 0..eligible')
            if not isinstance(s, numbers.Real) or isinstance(s, bool) or not math.isfinite(s) or s < 0 or (p == 0 and s != 0):
                raise ValueError(f'Record {position}, unit {u}, group {g}: log sum must be finite, >= 0 and 0 without detected cells')
        out.append([[int(p) for p in positives], [_log_sum(s, decimals) for s in sums]])
    return [position, out]


def write_release(out, *, metadata, genes, records, shard_size, generated_at, metric_contract, source_sha256,
                  aliases=None, log_sum_decimals=6) -> dict:
    """Validate and write a schema-3 release into `out` (absent or empty); returns the manifest.

    `records` may be any iterable (a generator), yielding [position, units] in position order.
    Nothing is left behind when validation fails part-way.
    """
    out = Path(out)
    if out.exists() and any(out.iterdir()):
        raise ValueError(f'{out} must be absent or empty')
    if not _is_count(shard_size) or shard_size < 1:
        raise ValueError('Shard size must be a positive integer')
    if not _is_count(log_sum_decimals):
        raise ValueError('log_sum_decimals must be a non-negative integer')
    if not isinstance(generated_at, str) or not generated_at:
        raise ValueError('generated_at must be given, so the release is reproducible')
    if not isinstance(metric_contract, dict) or not isinstance(source_sha256, dict) or not source_sha256:
        raise ValueError('metric_contract and source_sha256 must be dicts (source_sha256 non-empty)')
    units, groups = _check_metadata(metadata)
    # Counts may arrive as numpy integers; the wire holds plain JSON numbers.
    metadata = {**metadata, 'atlas_cells': int(metadata['atlas_cells']),
                'eligible': [[int(n) for n in row] for row in metadata['eligible']]}
    index = search_index(genes, aliases)
    gene_count = len(index['genes'])
    if not gene_count or (gene_count + shard_size - 1) // shard_size > MAX_SHARDS:
        raise ValueError('The release needs 1 to 9,999 gene shards')
    eligible = metadata['eligible']
    out.mkdir(parents=True, exist_ok=True)
    written = []
    try:
        files = [write_json(out, 'metadata.json.gz', metadata), write_json(out, 'search-index.json.gz', index)]
        written += [out / item['path'] for item in files]
        shard, position = [], 0
        for entry in records:
            if position >= gene_count:
                raise ValueError(f'More records than the {gene_count} genes')
            shard.append(_record(entry, position, units, groups, eligible, log_sum_decimals))
            position += 1
            if len(shard) == shard_size or position == gene_count:
                name = f'genes-{(position - 1) // shard_size:04d}.json.gz'
                files.append(write_json(out, name, shard, compresslevel=4))
                written.append(out / name)
                shard = []
        if position != gene_count:
            raise ValueError(f'{position} records for {gene_count} genes')
        manifest = {
            'atlas': metadata['atlas'], 'schema_version': SCHEMA_VERSION, 'generated_at': generated_at,
            'gene_count': gene_count, 'shard_size': shard_size, 'files': files,
            'compressed_payload_bytes': sum(item['bytes'] for item in files),
            'metric_contract': {'positivity': 'raw count >= 1', 'normalization': 'ln(1 + 10000 * count / cell total)',
                                **metric_contract, 'log_sum_decimals': log_sum_decimals},
            'source_sha256': source_sha256,
        }
        write_text(out / 'manifest.json', json.dumps(manifest, indent=2) + '\n')
        return manifest
    except BaseException:
        for path in written:
            path.unlink(missing_ok=True)
        raise
