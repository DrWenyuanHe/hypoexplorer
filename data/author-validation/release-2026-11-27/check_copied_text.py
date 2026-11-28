"""Find publication text and author table values copied into the data-2026-11-27 evidence parts.

usage: python -I check_copied_text.py [--write] [--verbose]
       python -I check_copied_text.py --part <unpacked parts root>

Adapted from codex-2026-11-21/check_copied_text.py. Candidates are every file in the release's
pass folders that the packer could ship (SOURCES.tsv, the passes' scripts, Markdown and JSON), read
from the source tree, so --write always rebuilds copied-text.json from the full set and never from
already-filtered parts. For each candidate, text is extracted from every third-party file kept for
the same accession in any pass (SOURCES.tsv rows with a URL, read by column name; third-party.json;
every table, paper, archive or API response the passes kept, including worksheet cells and archives
inside archives), and two overlaps are measured:

- copied words: runs of at least 12 consecutive normalized words shared with those files, classed
  as prose, table content or identifiers. A candidate, SOURCES.tsv included, with a run of 40 or
  more words is listed in copied-text.json and withheld by build_release_parts.mts. SEARCH_LOG.md
  counts too: the turbo passes wrote findings into README.md, quoting what they read.
- reused table values: (term, value) pairs, where a term is a gene-like word and a value a decimal
  rounded to three significant digits, that occur in the same row or line of those files and in
  the same line or JSON object of the candidate. Author table rows rarely survive as word runs
  (JSON keys and rounding interleave them), so a candidate sharing 3 or more pairs is reported for
  hand review. Confirmed ones go into author-tables.json `files`; reviewed ones that stay (our own
  values, or one cited value) go into its `kept` list.

--part rescans built parts instead: it fails if it finds no files, if a withheld record is present,
or if any shipped file is over the word limit or shares 3 or more pairs without a `kept` review.
"""
import html, io, json, os, re, subprocess, sys, tempfile, zipfile, gzip
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
SOURCES = ROOT / 'data/author-validation/continued-sources'
N, LIMIT, PAIRS = 12, 40, 3
PASS = re.compile(r'^(turbo-2026-11-1[56]-[a-z0-9]+|codex-2026-11-24)$')
TEXT_EXT = {'.xml', '.html', '.htm', '.txt', '.md', '.json', '.nxml', '.csv', '.tsv', '.soft', '.r', '.py', '.ipynb', ''}
OWN_EXT = {'.md', '.py', '.mts', '.ts', '.mjs', '.cjs', '.js', '.r', '.sh', '.ps1'}
WORD = re.compile(r"[a-z0-9]+(?:['’][a-z]+)?")
DECIMAL = re.compile(r'(?<![\w.])-?(?:\d+\.\d+(?:[eE][-+]?\d+)?|\d+[eE]-\d+)(?![\w.])')
TERM = re.compile(r'(?<![\w-])[A-Za-z][A-Za-z0-9-]{2,24}(?![\w-])')
GENERIC = set('fdr padj pvalue pval logfc log2fc lfc qvalue gene genes symbol true false null none nan '
              'down http https www doi org com up_down direction author registered value values mean '
              'median rho spearman pearson table supplementary figure results'.split())
STOP = set('the of and in to a with for was were is are by from on at as that this be or an not which after '
           'than between into using we our their its these those both each but also had has have been during per all'.split())
URLISH = re.compile(r'\b(https?|www|com|org|gov|doi|pdf|xlsx|zip|html|ftp|ncbi|nlm|nih|geo|suppl|gse\d*|gsm\d*|download|static|content|media|esm)\b')
PATH_COLS = ('path', 'file', 'local_path', 'local_file')
third_party = {f['path'] for f in json.loads((HERE / 'third-party.json').read_text('utf8'))['files']}
_tables = json.loads((HERE / 'author-tables.json').read_text('utf8'))
withheld = {f['path'] for f in _tables['files']} | {f['path'] for f in json.loads((HERE / 'copied-text.json').read_text('utf8'))['files']}
kept = {f['path'] for f in _tables.get('kept', [])}
# Against the source tree a withheld record counts as reviewed; in built parts it must be absent.
args = sys.argv[1:]
PART = Path(args[args.index('--part') + 1]) if '--part' in args else None
VERBOSE = '--verbose' in args
if PART and '--write' in args:
    sys.exit('--write rebuilds copied-text.json from the source tree; do not combine it with --part')


def words(text):
    return WORD.findall(text.lower())


def row_pairs(row):
    """(term, value) pairs within one row: gene-like words with decimals of 3+ significant digits,
    rounded to three so an author 0.065712 and a quoted 0.0657 match."""
    vals = set()
    for tok in DECIMAL.findall(row):
        mantissa = re.sub(r'[eE].*$', '', tok).replace('-', '').replace('.', '').lstrip('0').rstrip('0')
        if len(mantissa) >= 3:
            vals.add(f'{float(tok):.3g}')
    if not vals:
        return set()
    terms = {t.lower() for t in TERM.findall(row)} - STOP - GENERIC
    return {(t, v) for t in terms for v in vals}


def json_rows(node, out):
    """One row per JSON object or array: its scalar leaves (keys included)."""
    if isinstance(node, dict):
        scalars = [f'{k} {v}' for k, v in node.items() if not isinstance(v, (dict, list))]
        out.append(' '.join(scalars))
        for v in node.values():
            json_rows(v, out)
    elif isinstance(node, list):
        out.append(' '.join(str(v) for v in node if not isinstance(v, (dict, list))))
        for v in node:
            json_rows(v, out)
    return out


def candidate_pairs(path, text):
    rows = text.splitlines()
    if path.endswith('.json'):
        try:
            rows = json_rows(json.loads(text), [])
        except ValueError:
            pass
    return set().union(*(row_pairs(r) for r in rows)) if rows else set()


def pdf_text(path):
    return subprocess.run(['pdftotext', '-q', '-enc', 'UTF-8', str(path), '-'], capture_output=True, timeout=180).stdout.decode('utf8', 'replace')


def xlsx_text(z):
    shared = []
    if 'xl/sharedStrings.xml' in z.namelist():
        xml = z.read('xl/sharedStrings.xml').decode('utf8', 'replace')
        shared = [html.unescape(re.sub(r'<[^>]+>', '', si)) for si in re.findall(r'<si>(.*?)</si>', xml, re.S)]
    out = [' '.join(shared)]
    for n in sorted(n for n in z.namelist() if n.startswith('xl/worksheets/') and n.endswith('.xml')):
        xml = z.read(n).decode('utf8', 'replace')
        row_text = []
        for row in re.findall(r'<row[^>]*>(.*?)</row>', xml, re.S):
            cells = []
            for attrs, body in re.findall(r'<c([^>]*)>(.*?)</c>', row, re.S):
                v = re.search(r'<v>(.*?)</v>', body, re.S)
                t = re.search(r'<t[^>]*>(.*?)</t>', body, re.S)
                if 't="s"' in attrs and v and v.group(1).strip().isdigit() and int(v.group(1)) < len(shared):
                    cells.append(shared[int(v.group(1))])
                elif v:
                    cells.append(html.unescape(v.group(1)))
                elif t:
                    cells.append(html.unescape(t.group(1)))
            row_text.append(' '.join(cells))
        out.append('\n'.join(row_text))
    return '\n'.join(out)


def office_text(z):
    if any(n.startswith('xl/') for n in z.namelist()):
        return xlsx_text(z)
    names = [n for n in z.namelist() if n.endswith('.xml') and ('word/' in n or 'ppt/slides/' in n)]
    return html.unescape(re.sub(r'<[^>]+>', ' ', ' '.join(z.read(n).decode('utf8', 'replace') for n in names)))


def blob_text(name, raw, depth=0):
    low = name.lower()
    if low.endswith('.gz'):
        try:
            raw, low = gzip.decompress(raw), low[:-3]
        except Exception:
            return ''
    ext = Path(low).suffix
    try:
        if ext == '.pdf':
            # This pdftotext (xpdf 4) cannot read stdin, so archive members go through a temp file.
            fd, tmp = tempfile.mkstemp(suffix='.pdf')
            try:
                with os.fdopen(fd, 'wb') as fh:
                    fh.write(raw)
                return pdf_text(tmp)
            finally:
                os.unlink(tmp)
        if ext in ('.docx', '.pptx', '.xlsx'):
            with zipfile.ZipFile(io.BytesIO(raw)) as z:
                return office_text(z)
        if ext == '.zip':
            if depth > 2:
                return ''
            out = []
            with zipfile.ZipFile(io.BytesIO(raw)) as z:
                for info in z.infolist():
                    if not info.is_dir() and info.file_size < 60_000_000:
                        out.append(blob_text(info.filename, z.read(info), depth + 1))
            return ' '.join(out)
        if ext in TEXT_EXT or low.endswith('.response'):
            if b'\0' in raw[:4096]:
                return ''
            text = raw.decode('utf8', 'replace')
            if ext in ('.xml', '.html', '.htm', '.nxml') or text.lstrip().startswith('<'):
                text = html.unescape(re.sub(r'<[^>]+>', ' ', re.sub(r'(?is)<(script|style)[^>]*>.*?</\1>', ' ', text)))
            return text
    except Exception:
        return ''
    return ''


def source_text(p):
    if p.stat().st_size > 60_000_000:
        return ''
    if ext_of(p.name) == '.pdf' and not p.name.lower().endswith('.gz'):
        return pdf_text(p)
    return blob_text(p.name, p.read_bytes())


def kind(text):
    w = text.split()
    stop = sum(t in STOP for t in w) / len(w)
    num = sum(t.isdigit() for t in w) / len(w)
    if len(URLISH.findall(text)) / len(w) >= 0.12 or re.search(r'\b[0-9a-f]{20,}\b', text):
        return 'identifier'
    if num >= 0.3:
        return 'table'
    if stop >= 0.12:
        return 'prose'
    return 'identifier' if num < 0.1 and stop < 0.05 else 'table'


def runs_in(w, shingles):
    i, out = 0, []
    while i <= len(w) - N:
        if hash(' '.join(w[i:i + N])) in shingles:
            j = i
            while j + 1 <= len(w) - N and hash(' '.join(w[j + 1:j + 1 + N])) in shingles:
                j += 1
            out.append(' '.join(w[i:j + N]))
            i = j + N
        else:
            i += 1
    return out


def ext_of(name):
    low = name.lower()
    return Path(low[:-3] if low.endswith('.gz') else low).suffix


def downloads_for(acc_dir):
    """Every third-party file kept for one accession, in any pass."""
    found = set()
    for index in acc_dir.rglob('SOURCES.tsv'):
        lines = index.read_text('utf8', 'replace').splitlines()
        if not lines:
            continue
        cols = [c.strip().lower() for c in lines[0].split('\t')]
        pi = next((i for i, c in enumerate(cols) if c in PATH_COLS), None)
        ui = cols.index('url') if 'url' in cols else None
        if pi is None or ui is None:
            continue
        for row in lines[1:]:
            cells = row.split('\t')
            if len(cells) <= max(pi, ui) or not re.search(r'https?://', cells[ui]):
                continue
            p = cells[pi].strip().replace('\\', '/')
            at = p.find('data/author-validation/')
            found.add(ROOT / p[at:] if at >= 0 else index.parent / p)
    for f in acc_dir.rglob('*'):
        if not f.is_file():
            continue
        r = f.relative_to(ROOT).as_posix()
        if r in third_party or (ext_of(f.name) not in OWN_EXT and f.name != 'SOURCES.tsv' and not f.name.lower().endswith('.json')):
            found.add(f)
    return [f for f in found if f.is_file()]


def candidates(acc, downloads):
    """Files the packer could ship for one accession, (repository path, file): the passes' own
    scripts and records, not the third-party files they are compared with."""
    if PART:
        root = PART / 'data/author-validation/continued-sources' / acc
        files = [f for f in root.rglob('*') if f.is_file()] if root.is_dir() else []
        return [(f.relative_to(PART).as_posix(), f) for f in files]
    skip = {f.resolve() for f in downloads}
    out = []
    for d in (SOURCES / acc).iterdir():
        if d.is_dir() and PASS.match(d.name):
            for f in d.rglob('*'):
                if f.is_file() and f.resolve() not in skip and (f.name == 'SOURCES.tsv' or ext_of(f.name) in OWN_EXT or f.name.lower().endswith('.json')):
                    out.append((f.relative_to(ROOT).as_posix(), f))
    return out


accessions = sorted({d.parent.name for d in SOURCES.glob('*/*') if d.is_dir() and PASS.match(d.name)})
if PART:
    accessions = [a for a in accessions if (PART / 'data/author-validation/continued-sources' / a).is_dir()]
listed, review, summary, scanned, leaked = [], [], Counter(), 0, []
for acc in accessions:
    shingles, pairs = set(), set()
    downloads = downloads_for(SOURCES / acc)
    for f in downloads:
        text = source_text(f)
        w = words(text)
        shingles.update(hash(' '.join(w[i:i + N])) for i in range(len(w) - N + 1))
        for row in text.splitlines():
            pairs |= row_pairs(row)
    if VERBOSE:
        print(f'{acc}: {len(downloads)} third-party files, {len(shingles)} {N}-word shingles, {len(pairs)} table pairs')
    for path, f in sorted(candidates(acc, downloads)):
        scanned += 1
        if PART and path in withheld:
            leaked.append(path)
        text = f.read_text('utf8', 'replace')
        runs = runs_in(words(text), shingles)
        for run in runs:
            summary[kind(run)] += 1
            if VERBOSE and len(run.split()) >= 20:
                print(f'    {len(run.split()):3d} {kind(run):10s} {path}: {run[:140]}')
        shared = candidate_pairs(path, text) & pairs
        if len({v for _, v in shared}) >= PAIRS:
            review.append({'path': path, 'sharedPairs': len(shared), 'reviewed': path in kept or (not PART and path in withheld),
                           'examples': sorted(f'{t}={v}' for t, v in shared)[:8]})
        # Identifier-like runs count too, and so do SOURCES.tsv notes: a quoted statement is copied
        # text wherever it sits.
        worst = max(((len(r.split()), kind(r)) for r in runs), default=(0, ''))
        if worst[0] >= LIMIT:
            listed.append({'path': path, 'longestCopiedRun': worst[0], 'kind': worst[1]})

print(f'shared runs by kind: {dict(summary)}; files over the {LIMIT}-word limit: {len(listed)}')
for e in listed:
    print(f"  {e['longestCopiedRun']:4d} {e['kind']:5s} {e['path']}")
print(f'files sharing {PAIRS}+ table values with sources: {len(review)} ({sum(not r["reviewed"] for r in review)} not in author-tables.json)')
for r in review:
    print(f"  {r['sharedPairs']:4d} {'reviewed' if r['reviewed'] else 'REVIEW  '} {r['path']}  e.g. {r['examples']}")
if '--write' in args:
    (HERE / 'copied-text.json').write_text(json.dumps({'limitWords': LIMIT, 'shingleWords': N, 'files': listed}, indent=1) + '\n', encoding='utf8')
print(f'{scanned} candidate files in {len(accessions)} accessions')
if not scanned:
    sys.exit('no candidate files found')
if leaked:
    sys.exit('built parts carry withheld records: ' + ', '.join(leaked))
if PART and (listed or any(not r['reviewed'] for r in review)):
    sys.exit('built parts carry copied text or unreviewed author values')
