# Questions for authors, 2026-12-04

Generated from the refuter-corrected proposals in `corrected/` whose closure is `needs_author_contact`. Each question names the exact libraries; the answer would let the named check be decided. Nothing here has been sent.

## GSE289461 (mouse_arc_mettl14_gse289461)

Check: `reviewed_source_model_limitations`. Shen et al. describe four P0 control/knockout littermate pairs. All eight registered libraries match their public accessions, but the archive records, Figure S2 and Tables S1–S2 do not identify the two GSMs from each pair. The genotype-only model stays in review, and the missing litter key triggered the predeclared stop before either fit.

- For each P0 ARC–ME control library (GSM8791791 through GSM8791794), which knockout library (GSM8791795 through GSM8791798) was its littermate? Please provide the control GSM, knockout GSM and original litter identifier for each pair, using the same identifier wherever a litter contributed more than one pair. This key is needed to estimate how litter blocking affects the registered contrast.

## GSE201408 (pig_hypo_genotype_gse201408)

Check: `reviewed_source_model_limitations`. The paper documents ten litters, each contributing one pure Iberian and one crossbred pig, and the reviewed sources identify all 20 libraries without assigning individual pigs to litters. The planned fixed litter effects preserve genotype logFC for this balanced cohort. Their effect on uncertainty and FDR calls remains open.

- For each of the 20 HT/GSM rows in sample_identities.tsv, which dam or litter did the animal come from? A shared anonymous label for each pair is sufficient. Please include the pure-Iberian male whose library was deposited and omitted from the paper’s 19-animal DESeq2 analysis.

## GSE135007 (gse135007)

Check: `reviewed_source_model_limitations`. GEO and the run archives link 20 four-week hypothalamus specimens to 47 runs. Joining those records to the sampling methods identifies five Gough males from one natal litter. The reviewed sources leave the other 15 litter memberships unresolved, so the planned litter sensitivity stopped before fitting and the pipeline check remains at review.

- For each four-week hypothalamus specimen from GSM3983560 through GSM3983579, what were its natal-litter ID and postweaning cage ID? Please key each answer to the GSM or GEO tissue label and use shared IDs for littermates, including across sexes, and for cage mates.

## GSE284408 (mouse_arc_hfd_gse284408)

Check: `independent_replication`. All six registered ARC libraries can be traced to their sequencing runs. The paper, supplements and archive records do not identify the contributing mice or pools or establish the unit of diet assignment. Keep independent biological replication at not_assessed pending the authors’ library-to-animal and cage crosswalk.

- For each of C1-Arc, C2-Arc, C3-Arc, H1-Arc, H2-Arc and H3-Arc, which mouse ID or set of mouse IDs supplied the laser-captured tissue, did any mouse or RNA preparation contribute to more than one library, and what was each mouse’s cage ID? Was diet assigned independently to mice or to whole cages, and which of those units did each library represent?

## GSE235479 (mouse_hypo_hfhs_gse235479)

Check: `independent_replication`. The 12 registered NZO hypothalamus libraries match their public sample and run records. The reviewed sources document group housing and identify individual mice in six other tissues. Independent replication remains not_assessed pending the authors' library-to-mouse and diet-allocation records.

- For each of the 12 ORSAMs in crosswalk.tsv, which mice contributed hypothalamus tissue, which libraries share a contributor, which cage housed each contributor during diet exposure, and how was diet assigned to mice or cages?

## GSE157077 (mouse_scn_hfd_gse157077)

Check: `independent_replication`. For hfd_vs_chow, all 36 registered SCN library labels match the diet-specific columns in Datasets S5 and S6 and the GEO sample records. The paper and deposits leave the number of independent mice or disjoint tissue pools per arm unknown. Retain the December evidence with this proposal and preserve the sealed September replication ledger.

- For GSE157077 SCN libraries GSM4752118-GSM4752153, did each diet/time/REP label represent a different mouse or a separate tissue pool with no mouse contributing to another library? If tissue or RNA was shared, which GSMs share each mouse, pool member or extract, and how many independent biological units contributed per diet?

## GSE224780 (mouse_hypo_cox10_gse224780)

Check: `independent_replication`. Appendix Figure S7D reports n=6 per genotype for hypothalamic Agrp and Npy, and GEO contains four hypothalamic RNA libraries per genotype. The legend does not define what its n counts. The reviewed records trace every registered library to a sequencing run and leave the contributing mice and their overlap with the figure unresolved.

- For GSM7032015 through GSM7032022, did each library come from a separate mouse or a disjoint pool? If animals contributed to multiple libraries, which libraries share them? What does n=6 per genotype in S7D count, and which of the deposited libraries or source mice contributed to that panel?

## GSE229838 (mouse_hypo_pel_gse229838)

Check: `independent_replication`. The registered comparison contains three sham and three day-10 PEL hypothalamus libraries. The records identify each library, but the contributing mice and any shared preparations remain unknown, so independent replication remains not_assessed. The deposited expression values and published Fig. 2B point to GSM7178967 (SHAM-1) as the likely excluded sham.

- For each of GSM7178967, GSM7178968, GSM7178969, GSM7178961, GSM7178962 and GSM7178963, which mouse or mice supplied the hypothalamic RNA? Please give anonymized mouse IDs per library, identify each pool and its members, and indicate any tissue or RNA preparation shared across libraries.
- Can the authors confirm whether the Fig. S2I arrow marks SHAM-1 (GSM7178967), as the Fig. 2B means suggest, and provide the GSM corresponding to each Fig. 2A column?

## GSE252779 (mouse_hypo_celastrol_gse252779)

Check: `independent_replication`. Figure S1J, the count workbook and the sequencing archives identify four vehicle and four celastrol hypothalamic libraries. The paper describes terminal tissue collection and RNA extraction. The reviewed sources leave the number of independent mice or disjoint pools per arm unresolved. Keep independent replication at not_assessed. An explicit source declaration of what each sequenced alias represents could settle the check.

- For Hypo-Veh-1 through Hypo-Veh-4 (GSM8007235 through GSM8007238) and Hypo-CS-1 through Hypo-CS-4 (GSM8007243 through GSM8007246), did each library come from a different single mouse or a separate tissue pool, with no mouse, homogenate or RNA extraction shared between libraries? If the same arrangement held for all eight, please describe it and give the independent unit count in each arm. If arrangements differed or material was shared, please identify the affected library aliases and the mice or pools they shared, using anonymized IDs if available.

## GSE280030 (mouse_mhypoa_palmitate_gse280030)

Check: `independent_replication`. The three vehicle and four palmitate libraries reproduce their GEO gene counts exactly. The reviewed sources leave the number of independent culture preparations in each arm unknown. GSM8585946 links the GEO palmitate D40 count file to an SRA run whose original filename and spot count agree with the leptin D22 entry in Table S1.

- For CTR D3, D16 and D17 and PA D19, D20, D21 and D40, which independently initiated mHypoA-2/12 culture preparation supplied each RNA-seq library? Please give the parent culture, passage, seeding or experiment day, plate and well for each, identifying shared preparations within or across arms and any pooled wells or split RNA extracts.
- Which sequenced library and treatment produced the GEO D40 count file for GSM8585946? Please reconcile SRR31071079 (original file D22.fastq.gz) and SRR31071068 (D40.fastq.gz, linked to GSM8585952) against the sequencing sample sheet.

## GSE160467 (mouse_gt17_mkrn3_gse160467)

Check: `independent_replication`. All six registered libraries have matching GEO, BioSample, SRA and ENA records. The RNA-seq figure and Table S7 report three profiles per arm, but the sources do not say whether the cells were seeded and transfected independently. The experimental-design check remains not_assessed pending the authors’ library-to-preparation mapping.

- For each Fig. 5A RNA-seq library (GSM4873737–GSM4873742), which GT1-7 seeding and transfection produced the harvested RNA? Please give a preparation ID per GSM, indicate whether the cultures were initiated and transfected separately, and mark any shared seeding, passage/day, wells, pooled material or split RNA/library preparations across or within arms.

## GSE270378 (mouse_mhypoa_cbd_gse270378)

Check: `independent_replication`. The six registered libraries match the GEO, BioSample, SRA and ENA records and the authors’ sample labels. The public sources give three RNA profiles per arm and identify a separate qPCR repeat, but leave the independent culture count unknown in both arms.

- For the original 24-hour RNA-seq libraries A16–A18 (3 µM CBD) and A28–A30 (vehicle), which parent culture, passage, seeding or experimental day, plate and well supplied each library? Please identify any shared preparations, pools or RNA aliquots within or across arms, and which cultures received treatment independently.

## GSE275887 (mouse_hypothalamic_cells_mogroside_gse275887)

Check: `independent_replication`. GEO identifies three vehicle and three 160-micromolar mogroside V libraries as normal glucose. Their assigned-read totals and detected-gene sets match the paper's high-glucose labels. The authors need to clarify which medium the sequenced cells received and how many independently treated cultures contributed to each arm.

- For GSM8487265-GSM8487267 and GSM8487274-GSM8487276, which glucose concentration did each sequenced culture receive, and which preparation or preparations supplied its RNA? Please identify any shared seeding, treatment, split or pool within or across arms and the number of independently initiated and treated cultures per arm. If available, please relate the well and S3 labels to the GSMs.

## GSE253875 (mouse_gt17_alisolb_gse253875)

Check: `independent_replication`. The six registered libraries each match a GEO sample, BioSample, SRA experiment, sequencing run and original read-file pair. The public records do not identify which cultures supplied those libraries, so independent replication remains not_assessed.

- For each GSE253875 library (C1–C3 and A1–A3), which independently initiated GT1-7 culture preparation supplied the RNA? Please map each label to its parent culture, passage or seeding event, treatment day and well, identifying any shared preparations across arms, pooled wells, RNA aliquots, or library splits.

## GSE218188 (mouse_hypo_cp_ins2_gse218188)

Check: `independent_replication`. All ten registered hypothalamic libraries match the labels in Figure 4C and the original FASTQ filenames listed by SRA. The archive records and the paper leave the number of independent mice or disjoint tissue pools in each arm unresolved.

- For each registered hypothalamic library (G1, G2, G3, G4, G5 and F1, F2, F3, F5, F6), which individual mouse contributed tissue, or which mice contributed to any tissue or RNA pool used to make that library? Please identify any mouse, tissue preparation or RNA extract shared by multiple libraries, using anonymous IDs.
