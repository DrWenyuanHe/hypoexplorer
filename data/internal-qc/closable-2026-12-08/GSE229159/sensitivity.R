# Conditional analysis from PLAN.md, run only after a successful direct replay.
# Usage: python run_models.py sensitivity (the wrapper independently checks the replay).
evidence <- normalizePath(commandArgs(trailingOnly=TRUE)[1], winslash="/")
source("scripts/lib/de_common.R")
de_init(getwd())
r <- subset(read.delim("geo_replication/config/datasets.tsv", stringsAsFactors=FALSE), id=="GSE229159")
stopifnot(nrow(r)==1L)
registered_path <- file.path(repo_path(r$dir), "processed", "GSE229159_DE.tsv")
replay_path <- file.path(evidence, "replay", basename(r$dir), "processed", basename(registered_path))
stopifnot(file.exists(replay_path), identical(readLines(registered_path), readLines(replay_path)))
ss_map <- read.delim(file.path(evidence,"crosswalk.tsv"), stringsAsFactors=FALSE)
source_checks <- read.delim(file.path(evidence,"baseMean_check.tsv"), stringsAsFactors=FALSE)
stopifnot(nrow(source_checks)==405L, all(source_checks$inside_printed_interval=="True"))
prep <- prepare_config_dataset(r)
row_idx <- match(prep$ss$sample, ss_map$registered_sample)
stopifnot(!anyNA(row_idx), !anyDuplicated(row_idx),
          identical(as.character(prep$ss$group), ss_map$registered_group[row_idx]))
included <- ss_map$author_cohort[row_idx]=="retained"
stopifnot(identical(sort(prep$ss$sample[!included]), c("control_rat20","stress7d_rat01")),
          all(table(prep$ss$group[included])==5L))
registered <- read.delim(registered_path, stringsAsFactors=FALSE)
keep <- filterByExpr(DGEList(counts=prep$mat), prep$design)
keys <- rownames(prep$mat)[keep]
stopifnot(setequal(intersect(keys, prep$published), registered$symbol))
design <- model.matrix(~group, data=prep$ss[included,,drop=FALSE])
y <- DGEList(counts=prep$mat[keep,included,drop=FALSE])
y <- calcNormFactors(y)
y <- estimateDisp(y, design)
fit <- glmQLFit(y, design)
answer <- topTags(glmQLFTest(fit, coef=prep$coef), n=Inf)$table
stopifnot(setequal(rownames(answer),keys))
s <- answer[registered$symbol,,drop=FALSE]
stopifnot(identical(rownames(s),registered$symbol))
cmp <- data.frame(symbol=registered$symbol, registered_logFC=registered$logFC,
                  sensitivity_logFC=s$logFC, registered_FDR=registered$padj,
                  sensitivity_FDR=s$FDR, delta_logFC=s$logFC-registered$logFC)
stopifnot(all(is.finite(as.matrix(cmp[,-1]))))
baseline <- cmp$registered_FDR < .05
after <- cmp$sensitivity_FDR < .05
cmp$transition <- ifelse(baseline & !after,"lost",ifelse(after & !baseline,"gained",
                         ifelse(baseline,"retained","neither")))
out <- file.path(evidence,"sensitivity")
dir.create(out, showWarnings=FALSE)
write_tsv_lf(cmp,file.path(out,"by_symbol.tsv"))
ranked <- cmp[order(-abs(cmp$delta_logFC),cmp$symbol),]
write_tsv_lf(head(ranked,10),file.path(out,"largest_changes.tsv"))
same <- sign(cmp$registered_logFC)==sign(cmp$sensitivity_logFC)
metrics <- list(filtered_features=length(keys), published_symbols=nrow(cmp),
                pearson=cor(cmp$registered_logFC,cmp$sensitivity_logFC,method="pearson"),
                spearman=cor(cmp$registered_logFC,cmp$sensitivity_logFC,method="spearman"),
                signs_agree=sum(same), sign_agreement_fraction=mean(same),
                registered_calls=sum(baseline),sensitivity_calls=sum(after),
                gained=sum(after & !baseline),lost=sum(baseline & !after))
write_json_lf(metrics,file.path(out,"metrics.json"), auto_unbox=TRUE, digits=NA,pretty=TRUE)
write_lines_lf(capture.output(sessionInfo()), file.path(out,"sessionInfo.txt"))
print(metrics)
