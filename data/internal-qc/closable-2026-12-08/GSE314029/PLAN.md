# GSE314029 Gr2/Gr4 label conflict: expression check

Written before any computation in this folder.

**The conflict.** Two sources disagree about which arm got which treatment
(2026-11-24 review, `manual-review.json` flag):

- The authors' peripheral workbook (Extended Data Fig. 4) labels Gr2 GLP-1/GIP/Lani
  and Gr4 Lani.
- The linked NCBI BioSamples label Gr2 Lani and Gr4 GLP1:GIP:Lani.

Both sources agree that Gr3 is GLP1:GIP and that the vehicle arm is Vhcl. The
registered contrast (hypothalamus, Gr3 vs vehicle) does not use Gr2 or Gr4.

**Prediction.** GLP1:GIP:Lani contains the GLP1:GIP treatment and Lani contains
none of it. So within each tissue, the difference between the two Lani-containing
arms (`Gr2 − Gr4`) should carry Gr3's GLP1:GIP effect (`Gr3 − Vhcl`):

- a **positive** correlation means Gr2 is the triple combination, as the workbook says;
- a **negative** correlation means Gr4 is, as BioSample says.

This holds unless the two drugs interact so strongly that the GLP1:GIP response
reverses in the presence of Lani.

**Method.**

- **Input:** the deposited GEO count matrix
  (`GSE314029_lani_bulk_counts.tsv.gz`, 159 libraries), with arm, animal and tissue
  parsed from the GEO sample titles (`Gr<n>_<animal>_<tissue>`) and joined by library
  name. No author result values are used.
- **Expression units:**
  - Within each tissue (Hy, Liv, WAT, Quad, BS), keep genes with CPM ≥ 1 in at
    least half of that tissue's libraries.
  - Use log2(CPM + 1) with TMM-free library-size scaling.
  - Average libraries per animal before averaging per arm, so a repeat-labelled
    library does not count twice.
- **Statistics:**
  - Per tissue, take the Pearson and Spearman correlation between the arm-mean
    differences `Gr2 − Gr4` and `Gr3 − Vhcl` across the kept genes.
  - As a reference, also report `cor(Gr2 − Vhcl, Gr3 − Vhcl)` and
    `cor(Gr4 − Vhcl, Gr3 − Vhcl)`.
  - Check robustness by repeating within each tissue on the 500 genes with the
    largest |Gr3 − Vhcl|.

**Decision rule.**

- The expression data *corroborate* one source only if the `Gr2 − Gr4` correlation
  has the same sign in all five tissues, with |Spearman| ≥ 0.1 in at least three.
- Otherwise the result is inconclusive.
- In either case this is an inference from expression, not a record of what the
  animals received. The flag can be narrowed but not removed without the authors.
- No ledger status changes: the registered contrast is unaffected.
