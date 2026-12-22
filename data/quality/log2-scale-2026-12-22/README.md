# Second log2 removed from two studies, 2026-12-22

The September 2026 regeneration (v0.15.0.0, 2026-09-26) made the R steps for GSE157077 and
GSE135639 write expression as `log2(x + 1)`; before it, the builders read the deposited linear
values. The two bundle builders kept applying `log2(x + 1)` themselves, so the published sample
values were transformed twice. The files from before that regeneration had the correct values.

| File | Wrong until this correction |
|---|---|
| `mouse_pomc_maternal_hfd_gse135639/track_pomc.js` | every sample value (15,230 genes, 17 samples) |
| `mouse_scn_hfd_gse157077/track_scn.js` | every sample value (14,644 genes, 36 samples) |
| `mouse_scn_hfd_gse157077/timeseries_scn.js` | the same values in the time-series bundle |

Group means, SEMs, charts and exports built from those values were wrong with them. log2FC, p, FDR
and pathway results come from the R fits and did not change: `verify.py` checks that every field
except the sample values and the unit label is the same. The two track files now carry the
registry's unit name (`log2(FPKM + 1)`, `log2(normalized CPM + 1)`); the earlier files said
`log2-normalized`.

Over the genes with |log2FC| of at least 0.5, the median ratio of the stored group-mean difference
to log2FC was:

| Comparison | Before | After |
|---|---|---|
| GSE135639 HFD vs chow, P21 | 0.355 | 1.000 |
| GSE135639 HFD vs chow, P0 | 0.351 | 1.000 |
| GSE135639 P21 vs P0, chow | 0.275 | 1.000 |
| GSE135639 P21 vs P0, HFD | 0.275 | 1.000 |
| GSE157077 HFD vs control | 0.453 | 1.000 |

`successor.json` names the replaced and corrected bytes, the two builders and the verification.
`scripts/lib/historicalEvidence.mts` and `scripts/historical_evidence.py` pin that file's SHA-256,
accept only the corrected bytes and serve the earlier ones to sealed checks. The time-series file
continues the unit-only record in `data/quality/gse157077-timeseries-unit-2026-10-23/`, which stays
as written.

`preserved/` holds the three replaced files and the earlier time-series builder. It is not in git.
The data release `data-2026-12-13` ships the same three files, and `verify.py --restore` writes the
folder again from them. Verification also needs the R outputs that `pnpm run fetch:data` restores:

```powershell
python -I data/quality/log2-scale-2026-12-22/verify.py
```

`writeDatasetBundles` and `writeTimeSeriesBundle` now refuse a `log2(x + n)` track whose group-mean
differences do not follow its log2FC.
