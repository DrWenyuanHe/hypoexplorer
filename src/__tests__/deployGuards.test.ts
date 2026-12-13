import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  allAtlasProblems, ATLAS_DIRS, atlasFiles, atlasProblems, BUILT_ATLASES, FETCHED_ATLAS_DIRS, SECTION_INDEX, SECTIONED_ATLAS_DIRS,
} from '../../scripts/lib/deployInputs.mjs';
import { expandBraces, KEGG_NOTE, keggCollections, PUBLIC_RELEASE_MARKER, reducedBundleFindings, resolveWithheldRules } from '../../scripts/lib/publicDataRelease.mjs';
import { WITHHELD_BUNDLE_FIELDS } from '../../scripts/lib/withheldBundleFields.mjs';
import { EXTERNAL_LOOKUP_SHARDS } from '../expression-survey/externalReferenceFormat';

const roots: string[] = [];
function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'hypoexplorer-deploy-guards-'));
  roots.push(root);
  return root;
}
function put(root: string, relative: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
  writeFileSync(path.join(root, relative), text);
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

const SECTION_IMAGES = ['regions/section-1.webp', 'regions/section-2.webp', 'POMC/section-1.webp', 'POMC/section-2.webp'];

function writeAtlas(root: string, dir: string, options: { skip?: string; sections?: boolean } = {}): void {
  const manifest = { lookupShardCount: EXTERNAL_LOOKUP_SHARDS, valueShardCount: 2, validationPath: 'validation.json' };
  put(root, `expression/${dir}/manifest.json`, JSON.stringify(manifest));
  for (const file of atlasFiles(manifest)) if (file !== options.skip) put(root, `expression/${dir}/${file}`, '{}');
  if (!(options.sections ?? SECTIONED_ATLAS_DIRS.includes(dir))) return;
  const image = (file: string) => ({ section: Number(file.match(/(\d+)\.webp$/)![1]), file, bytes: 1, sha256: '0'.repeat(64) });
  put(root, `expression/${dir}/${SECTION_INDEX}`, JSON.stringify({
    schemaVersion: 3,
    regions: { images: SECTION_IMAGES.filter((file) => file.startsWith('regions/')).map(image) },
    genes: [{ symbol: 'POMC', images: SECTION_IMAGES.filter((file) => file.startsWith('POMC/')).map(image) }],
  }));
  for (const file of SECTION_IMAGES) if (`sections/${file}` !== options.skip) put(root, `expression/${dir}/sections/${file}`, 'RIFF');
}

describe('deploy inputs: reference atlases', () => {
  it('names the four atlas directories the app loads, and which are fetched or built here', () => {
    expect([...ATLAS_DIRS].sort()).toEqual(['allen-human', 'gtex', 'hpa', 'visium']);
    // GTEx, HPA and Allen come from the app host; Visium's source is tracked, so a checkout builds it.
    expect([...FETCHED_ATLAS_DIRS].sort()).toEqual(['allen-human', 'gtex', 'hpa']);
    expect(BUILT_ATLASES).toEqual([{ dir: 'visium', builder: 'scripts/build_visium_reference.mts' }]);
  });

  it('lists the validation report and every lookup and value shard', () => {
    const files = atlasFiles({ lookupShardCount: 2, valueShardCount: 3, validationPath: 'validation.json' });
    expect(files).toEqual(['validation.json', 'lookup/l0000.json', 'lookup/l0001.json', 'values/v0000.json', 'values/v0001.json', 'values/v0002.json']);
  });

  it('accepts complete atlases and reports missing or partial ones', () => {
    const root = scratch();
    for (const dir of ATLAS_DIRS) writeAtlas(root, dir);
    expect(allAtlasProblems(root, 'dist')).toEqual([]);

    const partial = scratch();
    writeAtlas(partial, 'gtex', { skip: 'values/v0001.json' });
    writeAtlas(partial, 'hpa');
    const problems = allAtlasProblems(partial, 'dist');
    expect(problems).toEqual([
      expect.stringContaining('dist/expression/gtex/ is missing 1 of'),
      'dist/expression/allen-human/manifest.json is missing',
      'dist/expression/visium/manifest.json is missing',
    ]);
  });

  it('requires the Visium section index and every image it names', () => {
    // A Visium atlas built before the section images existed passed as complete,
    // and deploys from 2026-12-11 shipped it without its carousel or maps.
    expect(SECTIONED_ATLAS_DIRS).toEqual(['visium']);
    const visium = (root: string) => atlasProblems(path.join(root, 'expression/visium'), 'public/expression/visium');

    const complete = scratch();
    writeAtlas(complete, 'visium');
    expect(visium(complete)).toEqual([]);

    const noSections = scratch();
    writeAtlas(noSections, 'visium', { sections: false });
    expect(visium(noSections)).toEqual(['public/expression/visium/sections/index.json is missing']);

    const missingImage = scratch();
    writeAtlas(missingImage, 'visium', { skip: 'sections/POMC/section-2.webp' });
    expect(visium(missingImage)).toEqual([expect.stringContaining('public/expression/visium/ is missing 1 of')]);
    expect(visium(missingImage)[0]).toContain('sections/POMC/section-2.webp');

    const unreadable = scratch();
    writeAtlas(unreadable, 'visium');
    put(unreadable, `expression/visium/${SECTION_INDEX}`, 'not json');
    expect(visium(unreadable)).toEqual(['public/expression/visium/sections/index.json does not parse']);

    const outsideRoot = scratch();
    writeAtlas(outsideRoot, 'visium');
    put(outsideRoot, `expression/visium/${SECTION_INDEX}`, JSON.stringify({ regions: { images: [{ file: '../../index.html' }] }, genes: [] }));
    expect(visium(outsideRoot)).toEqual(['public/expression/visium/sections/index.json names no valid section images']);

    // The fetched atlases carry no section images and need none.
    const gtex = scratch();
    writeAtlas(gtex, 'gtex');
    expect(atlasProblems(path.join(gtex, 'expression/gtex'), 'gtex')).toEqual([]);
  });

  it('rejects an unreadable manifest', () => {
    const root = scratch();
    put(root, 'expression/gtex/manifest.json', 'not json');
    expect(atlasProblems(path.join(root, 'expression/gtex'), 'gtex')).toEqual(['gtex/manifest.json does not parse']);
  });
});

describe('upload guard: public data release bundles', () => {
  const pathways = (kegg: string) => `var POP_PATHWAYS = {"GO_BP":[{"pathway":"GOBP_X"}],"KEGG":${kegg}};\n`;
  // The macaque check reads declared tracks through the bundle reader, under
  // the globals the registry's locators name.
  const macaque = (root: string, track: string, header = '') => {
    put(root, 'datasets/macaque_snrna/meta.js', 'var HX_MACAQUE_SNRNA_META = {"populations":["Ast1"]};\n');
    put(root, 'datasets/macaque_snrna/track_Ast1.js', `${header}var HX_MACAQUE_SNRNA_AST1 = ${track};\n`);
  };

  it('counts empty and populated KEGG collections', () => {
    expect(keggCollections(pathways('[]'))).toEqual({ total: 1, empty: 1 });
    expect(keggCollections(pathways('[{"pathway":"KEGG_RIBOSOME"}]'))).toEqual({ total: 1, empty: 0 });
    expect(keggCollections('var X = {"default":{"KEGG":[ ]},"byContrast":{"b":{"KEGG":[{"pathway":"KEGG_A"}]}}};')).toEqual({ total: 2, empty: 1 });
  });

  it('finds nothing in full bundles', async () => {
    const root = scratch();
    put(root, 'datasets/gse1/track_a.pathways.js', pathways('[{"pathway":"KEGG_RIBOSOME"}]'));
    // One empty KEGG collection beside a full one in the same bundle.
    put(root, 'datasets/gse2/track_b.pathways.js', 'var X = {"default":{"KEGG":[]},"byContrast":{"b":{"KEGG":[{"pathway":"KEGG_A"}]}}};\n');
    put(root, 'datasets/gse2/pathways_index.js', 'var X = ["GOBP_A","KEGG_A"];\n');
    macaque(root, '{"genes":[],"cpm":{"OXT":[1,2]}}');
    put(root, 'datasets/macaque_snrna/track_Ast1.pathways.js', `var HX_MACAQUE_SNRNA_AST1_PATH = ${pathways('[{"pathway":"KEGG_A"}]').slice('var POP_PATHWAYS = '.length)}`);
    expect(await reducedBundleFindings(root)).toEqual([]);
    expect(await reducedBundleFindings(root, { only: 'gse2' })).toEqual([]);
  });

  it('refuses a macaque track bundle that assigns another global instead of passing it', async () => {
    const root = scratch();
    put(root, 'datasets/macaque_snrna/meta.js', 'var HX_MACAQUE_SNRNA_META = {"populations":["Ast1"]};\n');
    put(root, 'datasets/macaque_snrna/track_Ast1.js', 'var POP = {"cpm":{}};\n');
    await expect(reducedBundleFindings(root)).rejects.toThrow('assigns POP; expected HX_MACAQUE_SNRNA_AST1');
  });

  it('checks every staged macaque track bundle, declared or not, even without meta.js', async () => {
    // The uploader publishes every file in the folder, so coverage cannot rest on meta.js.
    const bare = scratch();
    put(bare, 'datasets/macaque_snrna/track_Ast1.js', 'var HX_MACAQUE_SNRNA_AST1 = {"cpm":{}};\n');
    put(bare, 'datasets/macaque_snrna/track_Ast1.pathways.js', 'var HX_MACAQUE_SNRNA_AST1_PATH = {"KEGG":[{"pathway":"KEGG_A"}]};\n');
    expect(await reducedBundleFindings(bare, { only: 'macaque_snrna' })).toEqual([
      expect.stringContaining('1 of 1 datasets/macaque_snrna track bundles'),
    ]);

    const undeclared = scratch();
    macaque(undeclared, '{"cpm":{"OXT":[1,2]}}');
    put(undeclared, 'datasets/macaque_snrna/track_Ext2.js', 'var HX_MACAQUE_SNRNA_EXT2 = {"cpm":{}};\n');
    expect(await reducedBundleFindings(undeclared, { only: 'macaque_snrna' })).toEqual([
      expect.stringContaining('1 of 2 datasets/macaque_snrna track bundles'),
    ]);
    put(undeclared, 'datasets/macaque_snrna/track_Ext2.js', 'var POP = {"cpm":{}};\n');
    await expect(reducedBundleFindings(undeclared, { only: 'macaque_snrna' })).rejects.toThrow('assigns POP; expected HX_MACAQUE_SNRNA_EXT2');
  });

  it('checks a present field in an optional pathway sibling, which may lack it', async () => {
    const root = scratch();
    macaque(root, '{"cpm":{"OXT":[1,2]}}');
    put(root, 'datasets/macaque_snrna/track_Ast1.pathways.js', 'var HX_MACAQUE_SNRNA_AST1_PATH = {"KEGG":[{"pathway":"KEGG_A"}],"cpm":{}};\n');
    expect(await reducedBundleFindings(root, { only: 'macaque_snrna' })).toEqual([
      expect.stringContaining('1 of 1 datasets/macaque_snrna pathway bundles have an empty `cpm`'),
    ]);
  });

  it('recognizes the marker, the KEGG note, withheld CPM, KEGG-less pathway bundles and stripped indexes', async () => {
    const root = scratch();
    put(root, PUBLIC_RELEASE_MARKER, JSON.stringify({ tag: 'data-2026-11-06' }));
    put(root, KEGG_NOTE, '# KEGG is not included\n');
    put(root, 'datasets/gse1/track_a.pathways.js', pathways('[]'));
    put(root, 'datasets/gse1/pathways_index.js', 'var X = ["GOBP_A"];\n');
    macaque(root, '{"genes":[],"cpm":{}}', '// header\n');
    put(root, 'datasets/macaque_snrna/track_Ast1.pathways.js', 'var HX_MACAQUE_SNRNA_AST1_PATH = {"KEGG":[]};\n');
    const findings = await reducedBundleFindings(root);
    expect(findings).toEqual([
      expect.stringContaining('data-2026-11-06'),
      expect.stringContaining('KEGG_NOT_INCLUDED.md is present'),
      expect.stringContaining('1 of 1 datasets/macaque_snrna track bundles have an empty `cpm`'),
      '2 published pathway bundles hold no KEGG results (no KEGG collection, or every one empty), as in the public release: datasets/gse1/track_a.pathways.js, datasets/macaque_snrna/track_Ast1.pathways.js',
      '1 published pathway index names no KEGG pathway, as in the public release: datasets/gse1/pathways_index.js',
    ]);
  });

  it('judges a single-dataset upload by the markers and that dataset\'s own files', async () => {
    const root = scratch();
    put(root, 'datasets/gse1/track_a.pathways.js', pathways('[{"pathway":"KEGG_RIBOSOME"}]'));
    put(root, 'datasets/gse2/track_b.pathways.js', pathways('[]'));
    macaque(root, '{"cpm":{}}');
    expect(await reducedBundleFindings(root, { only: 'gse1' })).toEqual([]);
    expect(await reducedBundleFindings(root, { only: 'macaque_snrna' })).toHaveLength(1);
    // Every full pathway bundle has KEGG results, so one without is reduced even uploaded alone.
    expect(await reducedBundleFindings(root, { only: 'gse2' })).toEqual([
      expect.stringContaining('1 published pathway bundle holds no KEGG results'),
    ]);
    // The path-based marker applies whatever the scope.
    put(root, PUBLIC_RELEASE_MARKER, '{}');
    expect(await reducedBundleFindings(root, { only: 'gse1' })).toHaveLength(1);
  });

  it('checks each published pathway bundle and index on its own', async () => {
    const root = scratch();
    // One rebuilt sibling does not cover a restored one beside it.
    put(root, 'datasets/gse1/track_a.pathways.js', pathways('[{"pathway":"KEGG_A"}]'));
    put(root, 'datasets/gse1/track_b.pathways.js', pathways('[]'));
    // A rebuild from tables without KEGG writes no KEGG slot at all.
    put(root, 'datasets/gse1/track_c.pathways.js', 'var X = {"GO_BP":[{"pathway":"GOBP_A"}]};\n');
    // A stripped index beside full siblings.
    put(root, 'datasets/gse2/track_a.pathways.js', pathways('[{"pathway":"KEGG_A"}]'));
    put(root, 'datasets/gse2/pathways_index.js', 'var X = ["GOBP_A"];\n');
    // Nested files are published too.
    put(root, 'datasets/gse3/sub/track_a.pathways.js', pathways('[]'));
    expect(await reducedBundleFindings(root)).toEqual([
      '3 published pathway bundles hold no KEGG results (no KEGG collection, or every one empty), as in the public release: datasets/gse1/track_b.pathways.js, datasets/gse1/track_c.pathways.js, datasets/gse3/sub/track_a.pathways.js',
      expect.stringContaining('datasets/gse2/pathways_index.js'),
    ]);
    expect(await reducedBundleFindings(root, { only: 'gse2' })).toEqual([expect.stringContaining('datasets/gse2/pathways_index.js')]);
  });

  it('judges only the files the uploader publishes', async () => {
    const root = scratch();
    // A dotfile backup is never uploaded: a full one cannot vouch for the
    // published bundle, and a reduced one does not block the upload.
    put(root, 'datasets/gse1/.backup/track_a.pathways.js', pathways('[]'));
    put(root, 'datasets/gse1/.track_b.pathways.js', pathways('[{"pathway":"KEGG_A"}]'));
    put(root, 'datasets/gse1/track_a.pathways.js', pathways('[{"pathway":"KEGG_A"}]'));
    expect(await reducedBundleFindings(root, { only: 'gse1' })).toEqual([]);
    put(root, 'datasets/gse1/track_a.pathways.js', pathways('[]'));
    expect(await reducedBundleFindings(root, { only: 'gse1' })).toEqual([expect.stringContaining('datasets/gse1/track_a.pathways.js')]);
  });

  it('refuses the released macaque QC bundle, which loses its KEGG rows', async () => {
    const root = scratch();
    macaque(root, '{"cpm":{"OXT":[1,2]}}');
    put(root, 'datasets/macaque_snrna/qc_global.js', 'var HX_MACAQUE_SNRNA_QC = {"fgseaSummary":[{"db":"KEGG","n_fgsea_kegg_0.05":5}]};\n');
    // Other studies' QC bundles carry no KEGG in full either.
    put(root, 'datasets/gse1/qc_global.js', 'var X = {"fgseaSummary":[]};\n');
    expect(await reducedBundleFindings(root)).toEqual([]);
    put(root, 'datasets/macaque_snrna/qc_global.js', 'var HX_MACAQUE_SNRNA_QC = {"fgseaSummary":[{"db":"GO_BP"}]};\n');
    expect(await reducedBundleFindings(root, { only: 'macaque_snrna' })).toEqual([
      '1 published QC bundle mentions no KEGG result where the full one carries them, as in the public release: datasets/macaque_snrna/qc_global.js',
    ]);
    expect(await reducedBundleFindings(root, { only: 'gse1' })).toEqual([]);
  });

  it('lists at most five files and counts the rest', async () => {
    const root = scratch();
    for (const id of ['gse2', 'gse3', 'gse4', 'gse5', 'gse6', 'gse7']) put(root, `datasets/${id}/track_a.pathways.js`, pathways('[]'));
    expect(await reducedBundleFindings(root)).toEqual([expect.stringMatching(/^6 published pathway bundles .*datasets\/gse6\/track_a\.pathways\.js and 1 more$/)]);
  });

  it('refuses an --only value that is not one dataset directory', async () => {
    const root = scratch();
    for (const only of ['../datasets', 'gse1/sub', '..', 'a\\b', '']) {
      await expect(reducedBundleFindings(root, { only })).rejects.toThrow('expected a dataset id');
    }
  });

  describe('CircaDB per-sample values (step-4 decision D2)', () => {
    const PANDA = 'mouse_scn_circadian_panda2002';
    const GNF = 'mouse_scn_circadian_gnf1m';
    // The released shapes: track_scn.js {meta,qc,de,cpm} and timeseries_scn.js {meta,values}.
    const circadb = (root: string, id: string, { cpm = '{"Per1":[1,2]}', values = '{"Per1":[[1],[2]]}', kegg = '[{"pathway":"KEGG_A"}]' } = {}) => {
      const global = `HX_${id.toUpperCase()}`;
      put(root, `datasets/${id}/meta.js`, `var ${global}_META = {"populations":["scn"]};\n`);
      put(root, `datasets/${id}/track_scn.js`, `var ${global}_SCN = {"meta":{},"qc":{},"de":[],"cpm":${cpm}};\n`);
      put(root, `datasets/${id}/timeseries_scn.js`, `var ${global}_TS_SCN = {"meta":{},"values":${values}};\n`);
      put(root, `datasets/${id}/track_scn.pathways.js`, `var ${global}_SCN_PATH = {"GO_BP":[],"KEGG":${kegg}};\n`);
    };

    it('passes full bundles', async () => {
      const root = scratch();
      circadb(root, PANDA);
      circadb(root, GNF);
      expect(await reducedBundleFindings(root)).toEqual([]);
      expect(await reducedBundleFindings(root, { only: PANDA })).toEqual([]);
    });

    it('refuses an emptied cpm or values under --only, without the marker', async () => {
      const root = scratch();
      circadb(root, PANDA, { cpm: '{}' });
      circadb(root, GNF, { values: '{}' });
      expect(await reducedBundleFindings(root, { only: PANDA })).toEqual([
        `1 of 1 datasets/${PANDA} track bundles have an empty \`cpm\` (withheld CircaDB per-sample values), as the public release withholds it`,
      ]);
      expect(await reducedBundleFindings(root, { only: GNF })).toEqual([
        `1 of 1 datasets/${GNF} time-series bundles have an empty \`values\` (withheld CircaDB per-sample values), as the public release withholds it`,
      ]);
      expect(await reducedBundleFindings(root)).toHaveLength(2);
    });

    it('refuses the release as fetched: both fields emptied and KEGG stripped', async () => {
      const root = scratch();
      circadb(root, PANDA, { cpm: '{}', values: '{}', kegg: '[]' });
      expect(await reducedBundleFindings(root, { only: PANDA })).toEqual([
        expect.stringContaining('track bundles have an empty `cpm`'),
        expect.stringContaining('time-series bundles have an empty `values`'),
        expect.stringContaining(`datasets/${PANDA}/track_scn.pathways.js`),
      ]);
    });

    it('checks only the dataset an --only upload publishes', async () => {
      const root = scratch();
      circadb(root, PANDA, { cpm: '{}' });
      circadb(root, 'mouse_scn_circadian_gse70384');
      expect(await reducedBundleFindings(root, { only: 'mouse_scn_circadian_gse70384' })).toEqual([]);
    });

    it('refuses a required bundle without its field, but not an optional sibling', async () => {
      const root = scratch();
      circadb(root, PANDA);
      put(root, `datasets/${PANDA}/timeseries_scn.js`, `var HX_${PANDA.toUpperCase()}_TS_SCN = {"meta":{}};\n`);
      expect(await reducedBundleFindings(root, { only: PANDA })).toEqual([
        `1 of 1 datasets/${PANDA} time-series bundles lack \`values\` (withheld CircaDB per-sample values), which every full one carries`,
      ]);
    });

    it('ignores files the uploader would not publish', async () => {
      const root = scratch();
      circadb(root, GNF);
      // The uploader refuses a key with `..` and skips dotfiles; neither reaches R2.
      put(root, `datasets/${GNF}/track_scn..bak.js`, 'var POP = {"cpm":{}};\n');
      put(root, `datasets/${GNF}/.old/timeseries_scn.js`, 'var POP = {"values":{}};\n');
      expect(await reducedBundleFindings(root, { only: GNF })).toEqual([]);
    });

    it('checks an undeclared bundle and refuses one under the wrong global', async () => {
      const root = scratch();
      circadb(root, GNF);
      put(root, `datasets/${GNF}/timeseries_extra.js`, `var HX_${GNF.toUpperCase()}_TS_EXTRA = {"meta":{},"values":{}};\n`);
      expect(await reducedBundleFindings(root, { only: GNF })).toEqual([
        expect.stringContaining(`1 of 2 datasets/${GNF} time-series bundles`),
      ]);
      put(root, `datasets/${GNF}/timeseries_extra.js`, 'var POP = {"values":{}};\n');
      await expect(reducedBundleFindings(root, { only: GNF })).rejects.toThrow(`assigns POP; expected HX_${GNF.toUpperCase()}_TS_EXTRA`);
    });
  });

  it('holds the analysis release builder\'s withheld-field rules verbatim', () => {
    // A copy of hypoexplorer-analysis scripts/release/data-manifest.mjs WITHHELD_BUNDLE_FIELDS.
    expect(WITHHELD_BUNDLE_FIELDS.map(({ files, optional, field, empty }) => ({ files, optional, field, empty }))).toEqual([
      { files: ['public/datasets/macaque_snrna/track_*.js'], optional: ['public/datasets/macaque_snrna/track_*.pathways.js'], field: 'cpm', empty: {} },
      { files: ['public/datasets/mouse_scn_circadian_{panda2002,gnf1m}/track_*.js'], optional: ['public/datasets/mouse_scn_circadian_{panda2002,gnf1m}/track_*.pathways.js'], field: 'cpm', empty: {} },
      { files: ['public/datasets/mouse_scn_circadian_{panda2002,gnf1m}/timeseries_*.js'], optional: undefined, field: 'values', empty: {} },
    ]);
    expect(resolveWithheldRules().map(({ datasetId, kind, optional }) => `${datasetId}:${kind}${optional ? '?' : ''}`)).toEqual([
      'macaque_snrna:track', 'macaque_snrna:pathways?',
      'mouse_scn_circadian_panda2002:track', 'mouse_scn_circadian_gnf1m:track', 'mouse_scn_circadian_panda2002:pathways?', 'mouse_scn_circadian_gnf1m:pathways?',
      'mouse_scn_circadian_panda2002:timeSeries', 'mouse_scn_circadian_gnf1m:timeSeries',
    ]);
  });

  it('expands brace alternatives and fails on a rule the guard cannot check', () => {
    expect(expandBraces('a/{b,c}/x_{1,2}.js')).toEqual(['a/b/x_1.js', 'a/b/x_2.js', 'a/c/x_1.js', 'a/c/x_2.js']);
    expect(() => expandBraces('a/{b,c/x.js')).toThrow('unbalanced braces');
    const rule = { field: 'cpm', empty: {}, label: 'x' };
    expect(() => resolveWithheldRules([{ ...rule, files: ['public/datasets/x/qc_global.js'] }])).toThrow('the upload guard checks only');
    expect(() => resolveWithheldRules([{ ...rule, files: ['public/datasets/*/track_*.js'] }])).toThrow('expected public/datasets/<id>/<file name>');
    expect(() => resolveWithheldRules([{ ...rule, files: ['public/datasets/x/track_*.js'], optional: ['public/datasets/y/track_*.pathways.js'] }])).toThrow('no files glob of its rule names datasets/y');
  });
});
