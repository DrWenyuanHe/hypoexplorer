// Bundle fields the public data release withholds, per dataset.
//
// The release builder empties each `field` at the top level of every file a
// rule's `files` or `optional` glob matches (an `optional` file may lack the
// field), and the R2 uploader's reduced-bundle guard (publicDataRelease.mts)
// refuses to publish a bundle in which it finds that field empty.
//
// KEEP IN SYNC: hypoexplorer-analysis scripts/release/data-manifest.mjs
// WITHHELD_BUNDLE_FIELDS must hold the same rules: the entries below are a
// copy of it (files, optional, field, empty; label and notice are text). A
// rule the release applies but this list lacks lets a restored reduced bundle
// roll the production copy back.
//
// Globs are relative to the repository root and name dataset directories
// under public/datasets/, with `{a,b}` alternatives; `*` matches within a file
// name only. The guard locates track_*.js, track_*.pathways.js and
// timeseries_*.js files, and fails on any other.

export interface WithheldBundleField {
  files: readonly string[];
  optional?: readonly string[];
  field: string;
  empty: unknown;
  label: string;
  /** Which KEGG_NOT_INCLUDED.md paragraph the release builder writes for the rule. */
  notice?: string;
}

export const WITHHELD_BUNDLE_FIELDS: readonly WithheldBundleField[] = [
  { files: ['public/datasets/macaque_snrna/track_*.js'], optional: ['public/datasets/macaque_snrna/track_*.pathways.js'], field: 'cpm', empty: {}, label: 'withheld per-animal CPM', notice: 'macaque-cpm' },
  // CircaDB publishes no data terms for these two studies (step-4 decision D2).
  { files: ['public/datasets/mouse_scn_circadian_{panda2002,gnf1m}/track_*.js'], optional: ['public/datasets/mouse_scn_circadian_{panda2002,gnf1m}/track_*.pathways.js'], field: 'cpm', empty: {}, label: 'withheld CircaDB per-sample values', notice: 'circadb-per-sample' },
  { files: ['public/datasets/mouse_scn_circadian_{panda2002,gnf1m}/timeseries_*.js'], field: 'values', empty: {}, label: 'withheld CircaDB per-sample values', notice: 'circadb-per-sample' },
];
