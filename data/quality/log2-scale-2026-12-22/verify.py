"""Verify the GSE135639 and GSE157077 bundles whose sample values had log2 applied twice.

The check does not use the bundle builders. It parses the replaced and the current
bytes and proves, for every stored value:

- current value = the DE run's log2 expression file, rounded to 4 decimals;
- replaced value = log2(that file + 1), rounded to 4 decimals: the second log;
- nothing else differs: DE tables, gene order, samples, groups, QC and metadata are
  equal, except the unit label the two track files carried since before the
  2026-10-21 relabel ("log2-normalized", now the registry's unit);
- per contrast, median (difference of group means) / log2FC, before and after.

    python -I data/quality/log2-scale-2026-12-22/verify.py --finalize --prior-root DIR
        DIR holds the replaced files at their repository paths: the three bundles from
        the data release data-2026-12-13 and scripts/build_timeseries_bundles.mts from
        commit 754a8c3. Writes preserved/, verification.json and successor.json once.
    python -I data/quality/log2-scale-2026-12-22/verify.py [--restore --prior-root DIR]
        Repeats every comparison against preserved/ and the recorded bytes. --restore
        first writes preserved/ again from DIR, for a checkout without it.
"""
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
import csv
import gzip
import hashlib
import io
import json
import math
import statistics
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
PREFIX = HERE.relative_to(ROOT).as_posix()
SUPERSESSION = 'data/quality/regeneration-r460-2026-09-25/supersession.json'
UNIT_SUCCESSOR = 'data/quality/gse157077-timeseries-unit-2026-10-23/successor.json'
PRODUCERS = ['scripts/build_normalized_bundles.mts', 'scripts/build_timeseries_bundles.mts']
# The unit successor pins this producer, so its bytes are kept to re-verify that step.
PRIOR_PRODUCER = ('scripts/build_timeseries_bundles.mts', 'c1aa6eb0a2b51d0e830bf527f16335299bf82f3ad3fd670bd70f69d6ccc9ee8d')
SCN = 'geo_replication/datasets/GSE157077_mmus_scn_hfd/processed'
POMC = 'geo_replication/datasets/GSE135639_mmus_pomc_maternal_hfd/processed'
FILES = [
    dict(datasetId='mouse_pomc_maternal_hfd_gse135639', path='public/datasets/mouse_pomc_maternal_hfd_gse135639/track_pomc.js',
         priorSha256='e683ece7c40df1b0dda5beb3139075778e2021b6f96f74cfcd8037678738cc7b', priorBytes=8059252,
         expression=f'{POMC}/GSE135639_expression.tsv.gz', unit='log2(normalized CPM + 1)',
         contrasts=dict(hfd_vs_chow_p21=('chow_p21', 'hfd_p21'), hfd_vs_chow_p0=('chow_p0', 'hfd_p0'),
                        p21_vs_p0_chow=('chow_p0', 'chow_p21'), p21_vs_p0_hfd=('hfd_p0', 'hfd_p21'))),
    dict(datasetId='mouse_scn_hfd_gse157077', path='public/datasets/mouse_scn_hfd_gse157077/track_scn.js',
         priorSha256='5b3b2078aba4363f50ded3bd11e51baa42dff79ef521a8c9baeeda3c6b2bc6c5', priorBytes=5246880,
         expression=f'{SCN}/GSE157077_expression.tsv.gz', unit='log2(FPKM + 1)',
         contrasts=dict(hfd_vs_chow=('control', 'case'))),
    dict(datasetId='mouse_scn_hfd_gse157077', path='public/datasets/mouse_scn_hfd_gse157077/timeseries_scn.js',
         priorSha256='342c68235d750bf58e21b06d79589d004ec5e635bd18e3ed329b3a6948fdae72', priorBytes=3789027,
         expression=f'{SCN}/GSE157077_expression.tsv.gz', unit='log2(FPKM + 1)',
         contrasts=dict(hfd_vs_chow=('control', 'case')), de='public/datasets/mouse_scn_hfd_gse157077/track_scn.js'),
]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def pin(path):
    return dict(path=path, sha256=sha((ROOT / path).read_bytes()))


def body(data):
    return (json.dumps(data, indent=2, ensure_ascii=False) + '\n').encode('utf-8')


def parse(data):
    return json.loads(data.decode('utf-8').split('=', 1)[1].strip().removesuffix(';'))


def to_fixed4(value):
    """JavaScript's Number(value.toFixed(4)): decimal ties of the exact double round up."""
    return float(Decimal(value).quantize(Decimal('0.0001'), rounding=ROUND_HALF_UP))


def expression(path):
    with gzip.open(io.BytesIO((ROOT / path).read_bytes()), 'rt', encoding='utf-8', newline='') as handle:
        rows = csv.reader(handle, delimiter='\t')
        samples = next(rows)[1:]
        return samples, {row[0]: [float(v) for v in row[1:]] for row in rows}


def scale(values, effects, baseline, case):
    ratios = []
    for row in effects:
        if abs(row['logFC']) < 0.5:
            continue
        v = values[row['gene']]
        difference = statistics.fmean(v[i] for i in case) - statistics.fmean(v[i] for i in baseline)
        ratios.append(difference / row['logFC'])
    return dict(genes=len(ratios), median=round(statistics.median(ratios), 4))


def verify(spec, prior_bytes):
    current_bytes = (ROOT / spec['path']).read_bytes()
    assert sha(prior_bytes) == spec['priorSha256'] and len(prior_bytes) == spec['priorBytes'], f"Not the replaced bytes: {spec['path']}"
    before, after = parse(prior_bytes), parse(current_bytes)
    series = 'de' in spec
    field = 'values' if series else 'cpm'
    old, new = before.pop(field), after.pop(field)

    # Everything outside the sample values.
    old_unit = before['meta']['expressionUnit']
    assert after['meta']['expressionUnit'] == spec['unit'] and old_unit == (spec['unit'] if series else 'log2-normalized')
    before['meta']['expressionUnit'] = spec['unit']
    assert json.dumps(before) == json.dumps(after), f"More than the sample values changed: {spec['path']}"
    assert list(old) == list(new), f"Gene order changed: {spec['path']}"

    # Every value, old and new, from the table the DE run wrote.
    samples, table = expression(spec['expression'])
    order = [s['id'] for s in after['meta']['samples']] if series else after['meta']['sampleOrder']
    columns = [samples.index(name) for name in order]
    entries = 0
    for gene, row in new.items():
        source = [table[gene][c] for c in columns]
        assert row == [to_fixed4(v) for v in source], f"{spec['path']}: {gene} is not the DE run's value"
        assert old[gene] == [to_fixed4(math.log2(v + 1)) for v in source], f"{spec['path']}: {gene} was not logged twice"
        entries += len(row)

    if series:
        tables = parse((ROOT / spec['de']).read_bytes())
        arm = lambda key: [i for i, s in enumerate(after['meta']['samples']) if s['arm'] == key]
    else:
        tables = after
        arm = lambda key: [order.index(name) for name in after['meta']['groupSamples'][key]]
    extra = tables.get('deByContrast') or {}
    ratios = {}
    for contrast, (baseline, case) in spec['contrasts'].items():
        effects = extra.get(contrast, tables['de'])
        ratios[contrast] = dict(before=scale(old, effects, arm(baseline), arm(case)), after=scale(new, effects, arm(baseline), arm(case)))
        assert 0.9 <= ratios[contrast]['after']['median'] <= 1.1 and ratios[contrast]['before']['median'] < 0.9, contrast
    assert set(extra) <= set(spec['contrasts']) and len(spec['contrasts']) == len(extra) + 1
    return dict(datasetId=spec['datasetId'], path=spec['path'], priorSha256=spec['priorSha256'], priorBytes=spec['priorBytes'],
                newSha256=sha(current_bytes), newBytes=len(current_bytes), genes=len(new), samples=len(order), valuesChecked=entries,
                currentValuesEqualExpressionFile=True, priorValuesEqualSecondLog=True, allOtherFieldsIdentical=True,
                priorUnitLabel=old_unit, unit=spec['unit'], expression=pin(spec['expression']), medianDifferenceOverLog2FC=ratios)


def run(prior):
    return dict(schemaVersion=1, status='PASS', correctionId='log2-scale-2026-12-22',
                files=[verify(spec, prior(spec)) for spec in FILES], verifier=pin(f'{PREFIX}/verify.py'))


def archive(digest):
    return f'{PREFIX}/preserved/{digest}.gz'


def preserved(digest):
    data = gzip.decompress((ROOT / archive(digest)).read_bytes())
    assert sha(data) == digest, f'Preserved bytes changed: {digest}'
    return data


finalize = '--finalize' in sys.argv
assert not (finalize and (HERE / 'successor.json').exists()), 'Finalized declarations are immutable'
if finalize or '--restore' in sys.argv:
    source = Path(sys.argv[sys.argv.index('--prior-root') + 1])
    (HERE / 'preserved').mkdir(exist_ok=True)
    for path, digest in [PRIOR_PRODUCER, *((spec['path'], spec['priorSha256']) for spec in FILES)]:
        data = (source / path).read_bytes()
        assert sha(data) == digest, f'Not the replaced bytes: {path}'
        (ROOT / archive(digest)).write_bytes(gzip.compress(data, mtime=0))

result = run(lambda spec: preserved(spec['priorSha256']))
if finalize:
    receipt = body(result)
    (HERE / 'verification.json').write_bytes(receipt)
    keys = ['datasetId', 'path', 'priorSha256', 'priorBytes', 'newSha256', 'newBytes']
    (HERE / 'successor.json').write_bytes(body(dict(
        schemaVersion=1, state='finalized', correctionId='log2-scale-2026-12-22',
        predecessorManifest=pin(SUPERSESSION), unitSuccessor=pin(UNIT_SUCCESSOR),
        producers=[pin(path) for path in PRODUCERS],
        priorProducer=dict(path=PRIOR_PRODUCER[0], sha256=PRIOR_PRODUCER[1], archivePath=archive(PRIOR_PRODUCER[1])),
        verification=dict(path=f'{PREFIX}/verification.json', sha256=sha(receipt)),
        records=[{**{key: item[key] for key in keys}, 'archivePath': archive(item['priorSha256'])} for item in result['files']])))
else:
    manifest = json.loads((HERE / 'successor.json').read_text(encoding='utf-8'))
    assert manifest['schemaVersion'] == 1 and manifest['state'] == 'finalized'
    for record in [manifest['predecessorManifest'], manifest['unitSuccessor'], manifest['verification'], *manifest['producers']]:
        assert pin(record['path']) == record, f"Changed since the record was finalized: {record['path']}"
    preserved(manifest['priorProducer']['sha256'])
    assert body(result) == (HERE / 'verification.json').read_bytes(), 'The verification no longer reproduces'
    assert [(r['path'], r['priorSha256'], r['newSha256']) for r in manifest['records']] \
        == [(r['path'], r['priorSha256'], r['newSha256']) for r in result['files']]

print(json.dumps(dict(status='PASS', manifestSha256=sha((HERE / 'successor.json').read_bytes()),
                      valuesChecked=sum(item['valuesChecked'] for item in result['files']))))
