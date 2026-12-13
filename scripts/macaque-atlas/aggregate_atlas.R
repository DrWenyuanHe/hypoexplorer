## ============================================================
## aggregate_atlas.R
## Per-nucleus detection aggregates for the macaque single-nucleus atlas
## (Lei et al. 2024 Cell Metab, CNP0003785; the registered macaque_snrna dataset).
##
## For each of the six per-animal Seurat objects, one at a time, and for each of
## the 63 populations data/raw/scripts/run_atlas_r460.R assigns nuclei to, it
## writes per feature:
##   detected  nuclei with a raw count >= 1;
##   log sum   the sum over those nuclei of ln(1 + 10,000 * count / nucleus total),
##             where the nucleus total is the column sum of the RNA counts layer
##             over all 16,283 features (NOT nCount_RNA, which differs in every
##             nucleus of these objects);
##   nuclei    nuclei of the population in that animal.
## scripts/macaque-atlas/export_macaque_atlas.py turns them into the browser release.
##
## Usage (R 4.6.0 only; the folder holding HCA_Macaque001_S00[1-6].rds is passed
## through the environment, never written into a tracked file):
##   HX_MACAQUE_RDS_DIR=<raw_data dir> <Rscript 4.6.0> scripts/macaque-atlas/aggregate_atlas.R [options]
## Options:
##   --input-dir=DIR        the RDS folder (default: HX_MACAQUE_RDS_DIR)
##   --out=DIR              output folder, absent or empty
##                          (default data/macaque-atlas/build/<release tag>/aggregates)
##   --pseudobulk-dir=DIR   the maintainer-held run_atlas_r460.R pseudobulk folder:
##                          every population's count sums must equal its files
##   --check                rebuild into a temporary folder and compare the content
##                          SHA-256 of every output with --out and with the pins in
##                          data/macaque-atlas/provenance.json; exit 1 on any difference
##
## Before reading an object it checks the file's size and SHA-256 against
## data/macaque-atlas/provenance.json, so a missing, partial or cloud-only
## placeholder file stops the run. Every nucleus must fall in exactly one
## population, and the nuclei per population and animal must equal the 378
## pinned counts (the same counts hypoexplorer.com publishes for the dataset).
## Runbook: data/macaque-atlas/README.md.
## ============================================================

if (!identical(paste(R.version$major, R.version$minor, sep = "."), "4.6.0")) {
  stop("aggregate_atlas.R runs only under R 4.6.0 (this is ", R.version.string, ")", call. = FALSE)
}
suppressPackageStartupMessages({ library(Matrix); library(SeuratObject); library(data.table) })

# -------- Arguments --------
.args <- commandArgs(trailingOnly = TRUE)
argVal <- function(name, env = NULL, default = "") {
  hit <- grep(paste0("^--", name, "="), .args, value = TRUE)
  if (length(hit)) return(sub(paste0("^--", name, "="), "", hit[[length(hit)]]))
  if (!is.null(env) && nzchar(Sys.getenv(env))) return(Sys.getenv(env))
  default
}
known <- c("^--input-dir=", "^--out=", "^--pseudobulk-dir=", "^--check$")
unknown <- .args[!vapply(.args, function(a) any(vapply(known, grepl, logical(1), x = a)), logical(1))]
if (length(unknown)) stop("Unknown argument(s): ", paste(unknown, collapse = " "), call. = FALSE)

scriptArg <- grep("^--file=", commandArgs(FALSE), value = TRUE)
if (!length(scriptArg)) stop("Run this file with Rscript", call. = FALSE)
SCRIPT <- normalizePath(sub("^--file=", "", scriptArg[[1L]]), winslash = "/", mustWork = TRUE)
ROOT <- dirname(dirname(dirname(SCRIPT)))
PROV_PATH <- file.path(ROOT, "data", "macaque-atlas", "provenance.json")
PROV <- jsonlite::fromJSON(PROV_PATH, simplifyVector = TRUE)

INPUT_DIR <- argVal("input-dir", "HX_MACAQUE_RDS_DIR")
if (!nzchar(INPUT_DIR)) stop("Set HX_MACAQUE_RDS_DIR (or pass --input-dir) to the folder holding the six RDS files", call. = FALSE)
OUT <- argVal("out", NULL, file.path(ROOT, "data", "macaque-atlas", "build", PROV$release$tag, "aggregates"))
PB_DIR <- argVal("pseudobulk-dir")
CHECK <- "--check" %in% .args

# -------- Fixed configuration --------
INPUTS <- PROV$inputs                       # file, animal, group, bytes, sha256, nuclei
SAMPLES <- INPUTS$animal
LABEL_COLUMN <- PROV$object$labelColumn     # celltype_level3_abbr
POPS <- PROV$populations                    # id, label, pattern, class, nuclei (per animal)
EXPECTED_NUCLEI <- do.call(rbind, POPS$nuclei)
dimnames(EXPECTED_NUCLEI) <- list(POPS$id, SAMPLES)
stopifnot(identical(dim(EXPECTED_NUCLEI), c(nrow(POPS), length(SAMPLES))),
          identical(as.numeric(colSums(EXPECTED_NUCLEI)), as.numeric(INPUTS$nuclei)))

## Copied from data/raw/scripts/run_atlas_r460.R (read there, never sourced): the
## curated neuronal codes and the non-neuronal labels, and buildRegistry, which turns
## the labels found in the objects into the 63 populations and their patterns.
subcluster_map <- c(
  "i0"="MEIS2/ONECUT1","i3"="DLX1","i4"="DLX1/B3GALNT2","i13"="RELN/EFNA5",
  "i14"="CCK/ST18","i15"="MEIS2/ESRRG","i17"="NR2F1/SLC7A3","i18"="NTS/ADCYAP1R1",
  "i19"="TAC1/FBN2","i20"="SST/CALCR","i23"="AGRP/MCTP2","i24"="CALCB/CRISPLD2",
  "i25"="LHX1/GRAMD2B","i26"="GALP/HTR2C","i32"="GAL/TAC1","i40"="GHRH/PIK3R1",
  "i42"="SST/NPY","i43"="KALRN/PTK2B","i45"="KIT/OTX2",
  "e1"="CBLN1/PDE1C","e2"="LEPR/KCNB2","e5"="GPC5/HTATSF1","e6"="NKAIN3/TSPAN6",
  "e7"="HTATSF1/PRLR","e8"="IQGAP2/PRDM13","e9"="POMC/TBX3","e10"="HMX3/SYNPR",
  "e11"="GPR50","e12"="CRH/RNPC3","e16"="PENK/OXT","e21"="CBLN2/ISLR2",
  "e22"="ESR1/TMEM114","e27"="CRHBP/ARPP21","e28"="HCRT/NPVF","e29"="CALB2/PSTPIP1",
  "e31"="IRX3/ANOS1","e33"="KISS1/ESR1","e34"="LHX1/COCH","e35"="EGR3/ETV3",
  "e36"="CARTPT/GHR","e37"="PMCH/DCN","e38"="NPY/ITGA8","e39"="AVP/CAPRIN2",
  "e41"="ADCYAP1/BDNF","e47"="HCRT/PDYN",
  "h44"="HDC","h46"="HDC/HPCAL1",
  "o30"="OXT/PTGFR")

nonneuronal_map <- list(
  list(meta="ast-1", id="Ast1", label="Astrocyte 1"),
  list(meta="ast-2", id="Ast2", label="Astrocyte 2"),
  list(meta="oligo-1", id="Oligo1", label="Oligodendrocyte 1"),
  list(meta="oligo-2", id="Oligo2", label="Oligodendrocyte 2"),
  list(meta="opc", id="OPC", label="OPC"),
  list(meta="cop", id="COP", label="COP"),
  list(meta="micro-1", id="Micro1", label="Microglia 1"),
  list(meta="micro-2", id="Micro2", label="Microglia 2"),
  list(meta="endothelial", id="Endo", label="Endothelial"),
  list(meta="ependy-1", id="Ependy1", label="Ependymal 1"),
  list(meta="ependy-2", id="Ependy2", label="Ependymal 2"),
  list(meta="fibro-1", id="Fibro1", label="Fibroblast 1"),
  list(meta="fibro-2", id="Fibro2", label="Fibroblast 2"),
  list(meta="tany_a", id="TanyA", label="Tanycyte A"),
  list(meta="tany_b", id="TanyB", label="Tanycyte B"))

safe_fs <- function(s) gsub("[^A-Za-z0-9._-]+", "_", s)
code_of <- function(lbl) {
  m <- regmatches(lbl, regexpr("^[a-z]+[0-9]+", lbl))
  if (length(m) == 0) NA_character_ else m
}

buildRegistry <- function(discovered) {
  discovered_codes <- unique(na.omit(vapply(discovered, code_of, character(1))))
  neuronal_ids <- c(intersect(names(subcluster_map), discovered_codes),
                    setdiff(discovered_codes, names(subcluster_map)))
  rows <- lapply(neuronal_ids, function(code) data.frame(
    id = code, label = if (code %in% names(subcluster_map)) subcluster_map[[code]] else code,
    pattern = paste0("^", code, "([:_]|$)"), class = "neuronal", stringsAsFactors = FALSE))
  for (nn in nonneuronal_map) if (nn$meta %in% discovered) rows[[length(rows) + 1]] <-
    data.frame(id = nn$id, label = nn$label, pattern = paste0("^", nn$meta, "$"),
               class = "non-neuronal", stringsAsFactors = FALSE)
  reg <- do.call(rbind, rows)
  reg$dir <- paste0(reg$id, "__", safe_fs(reg$label))
  reg
}

# -------- Small utilities --------
pkgv <- function(p) as.character(packageVersion(p))
# The bytes of a file as stored (raw = TRUE: R would otherwise decompress a gzip file).
sha256File <- function(path) {
  con <- file(path, "rb", raw = TRUE); on.exit(close(con))
  unclass(as.character(openssl::sha256(con)))
}
# The decompressed content of a .gz output, or the bytes of any other output.
sha256Content <- function(path) {
  con <- if (grepl("\\.gz$", path)) gzfile(path, "rb") else file(path, "rb", raw = TRUE)
  on.exit(close(con))
  unclass(as.character(openssl::sha256(con)))
}
sha256Lines <- function(lines) unclass(as.character(openssl::sha256(charToRaw(paste(lines, collapse = "\n")))))
fwriteLF <- function(x, file, ...) data.table::fwrite(x, file, sep = "\t", eol = "\n", ...)
writeLinesLF <- function(lines, path) {
  con <- file(path, open = "wb"); on.exit(close(con))
  writeLines(lines, con, sep = "\n")
}
writeKV <- function(values, path) {
  stopifnot(!anyDuplicated(names(values)), !anyNA(values), all(nzchar(values)))
  kv <- data.frame(k = names(values), value = unname(values), stringsAsFactors = FALSE)
  names(kv)[1] <- "key"
  fwriteLF(kv, path)
}
elapsed <- function(t0) sprintf("%.0fs", as.numeric(difftime(Sys.time(), t0, units = "secs")))

# -------- Runtime and inputs --------
runtime <- c(r = R.version.string, SeuratObject = pkgv("SeuratObject"), Matrix = pkgv("Matrix"),
             data.table = pkgv("data.table"), jsonlite = pkgv("jsonlite"), openssl = pkgv("openssl"))
pinnedRuntime <- unlist(PROV$aggregation$runtime)
if (!identical(sort(names(pinnedRuntime)), sort(names(runtime))) || !identical(runtime[names(pinnedRuntime)], pinnedRuntime)) {
  stop("The R runtime differs from data/macaque-atlas/provenance.json aggregation.runtime:\n  pinned  ",
       paste(names(pinnedRuntime), pinnedRuntime, collapse = "; "), "\n  running ",
       paste(names(runtime), runtime, collapse = "; "), call. = FALSE)
}

verifyInputs <- function() {
  for (i in seq_len(nrow(INPUTS))) {
    name <- INPUTS$file[i]
    path <- file.path(INPUT_DIR, name)
    if (!file.exists(path)) stop(name, " is missing from the input folder", call. = FALSE)
    size <- file.size(path)
    if (!isTRUE(all.equal(as.numeric(size), as.numeric(INPUTS$bytes[i])))) {
      stop(name, " is ", format(size, big.mark = ","), " bytes, expected ", format(INPUTS$bytes[i], big.mark = ","), call. = FALSE)
    }
    # Reads every byte, so a cloud-only placeholder that cannot be fetched fails here, before readRDS.
    actual <- sha256File(path)
    if (!identical(actual, INPUTS$sha256[i])) stop(name, " SHA-256 ", actual, " does not match the pin ", INPUTS$sha256[i], call. = FALSE)
    cat("verified ", name, "\n", sep = "")
  }
}

## The maintainer-held pseudobulk count sums (run_atlas_r460.R stage 1), one gene x
## animal matrix per population, read once.
readPseudobulk <- function(dir) {
  pcc <- read.delim(file.path(dir, "population_cell_counts.tsv"), check.names = FALSE, colClasses = "character")
  if (!identical(pcc$id, POPS$id) || !identical(pcc$pattern, POPS$pattern)) {
    stop("population_cell_counts.tsv names other populations than provenance.json", call. = FALSE)
  }
  counted <- matrix(as.integer(unlist(pcc[SAMPLES])), nrow(pcc), dimnames = list(pcc$id, SAMPLES))
  if (!identical(counted, EXPECTED_NUCLEI + 0L)) stop("population_cell_counts.tsv nuclei differ from provenance.json", call. = FALSE)
  setNames(lapply(pcc$pseudobulk_file, function(f) {
    con <- gzfile(file.path(dir, f))
    d <- read.delim(con, check.names = FALSE, quote = "\"", colClasses = c(gene = "character"))
    m <- as.matrix(d[SAMPLES]); rownames(m) <- d$gene
    m
  }), pcc$id)
}

## One animal: its counts layer, every nucleus assigned to one population, and the
## per-population detected nuclei (D), log sums (L) and count sums (C).
aggregateAnimal <- function(s) {
  t0 <- Sys.time()
  x <- readRDS(file.path(INPUT_DIR, INPUTS$file[INPUTS$animal == s]))
  m <- SeuratObject::LayerData(x[["RNA"]], layer = "counts")
  md <- x@meta.data
  rm(x); invisible(gc())
  if (!LABEL_COLUMN %in% colnames(md)) stop(s, ": no ", LABEL_COLUMN, " column", call. = FALSE)
  if (!is(m, "dgCMatrix")) stop(s, ": the counts layer is not a dgCMatrix", call. = FALSE)
  if (!identical(rownames(md), colnames(m))) stop(s, ": metadata and counts disagree on the nuclei", call. = FALSE)
  # Integer counts, every stored entry at least 1: a stored zero would count as detected.
  if (!all(m@x >= 1) || !all(m@x == round(m@x))) stop(s, ": the counts layer is not positive integer counts", call. = FALSE)
  features <- rownames(m)
  if (anyDuplicated(features)) stop(s, ": duplicate feature names", call. = FALSE)
  if (length(features) != PROV$object$features || !identical(sha256Lines(features), PROV$object$featuresSha256)) {
    stop(s, ": the features differ from the pinned feature list", call. = FALSE)
  }
  if (ncol(m) != INPUTS$nuclei[INPUTS$animal == s]) stop(s, ": ", ncol(m), " nuclei, expected ", INPUTS$nuclei[INPUTS$animal == s], call. = FALSE)

  lab <- tolower(trimws(as.character(md[[LABEL_COLUMN]])))
  rm(md)
  if (anyNA(lab) || !all(nzchar(lab))) stop(s, ": a nucleus has no ", LABEL_COLUMN, call. = FALSE)
  popOf <- rep(NA_integer_, length(lab))
  for (k in seq_len(nrow(POPS))) {
    hit <- grepl(POPS$pattern[k], lab)
    if (any(!is.na(popOf[hit]))) stop(s, ": a nucleus matches two populations (", POPS$id[k], ")", call. = FALSE)
    popOf[hit] <- k
  }
  if (anyNA(popOf)) {
    stop(s, ": ", sum(is.na(popOf)), " nuclei match no population (", paste(head(unique(lab[is.na(popOf)]), 5), collapse = ", "), ")", call. = FALSE)
  }
  ind <- sparseMatrix(i = seq_along(lab), j = popOf, x = 1, dims = c(length(lab), nrow(POPS)), dimnames = list(NULL, POPS$id))
  nuclei <- as.integer(colSums(ind))
  if (!identical(nuclei, as.integer(EXPECTED_NUCLEI[, s]))) {
    bad <- which(nuclei != EXPECTED_NUCLEI[, s])
    stop(s, ": nuclei per population differ from the pins at ", paste(POPS$id[bad], collapse = ", "), call. = FALSE)
  }

  lib <- colSums(m)
  if (any(lib <= 0)) stop(s, ": a nucleus has no counts", call. = FALSE)
  C <- as.matrix(m %*% ind)
  scale <- rep(1e4 / lib, diff(m@p))
  m@x <- log1p(m@x * scale)
  rm(scale); invisible(gc())
  L <- as.matrix(m %*% ind)
  m@x[] <- 1
  D <- as.matrix(m %*% ind)
  rm(m, ind); invisible(gc())
  if (any(D != round(D))) stop(s, ": detected counts are not whole numbers", call. = FALSE)
  D <- matrix(as.integer(D), nrow(D), dimnames = dimnames(D))
  rownames(C) <- rownames(L) <- rownames(D) <- features
  cat(sprintf("  %s: %d nuclei, %d features, every nucleus in one of %d populations (%s)\n",
              s, length(lab), length(features), nrow(POPS), elapsed(t0)))
  list(features = features, labels = unique(lab), nuclei = nuclei, C = C, L = L, D = D)
}

## Writes the aggregates of every animal into `target` and returns the content SHA-256
## of each output file, by file name.
run <- function(target, pb) {
  dir.create(target, recursive = TRUE, showWarnings = FALSE)
  discovered <- character()
  outputs <- character()
  mismatches <- 0L
  pomc <- list()
  for (s in SAMPLES) {
    a <- aggregateAnimal(s)
    discovered <- union(discovered, a$labels)
    if (!is.null(pb)) {
      for (k in seq_len(nrow(POPS))) {
        v <- pb[[POPS$id[k]]][a$features, s]
        if (!identical(as.numeric(v), as.numeric(a$C[, k]))) mismatches <- mismatches + 1L
      }
    }
    pomc[[s]] <- a$C["POMC", c("e9", "i23")]
    files <- c(detected = paste0(s, ".detected.tsv.gz"), logsum = paste0(s, ".logsum.tsv.gz"), nuclei = paste0(s, ".nuclei.tsv"))
    # Log sums keep data.table's 15 significant digits; the release rounds them later.
    fwriteLF(data.table(gene = a$features, as.data.table(a$D)), file.path(target, files[["detected"]]), compress = "gzip")
    fwriteLF(data.table(gene = a$features, as.data.table(a$L)), file.path(target, files[["logsum"]]), compress = "gzip")
    fwriteLF(data.table(population = POPS$id, nuclei = a$nuclei), file.path(target, files[["nuclei"]]))
    for (f in files) outputs[[f]] <- sha256Content(file.path(target, f))
    rm(a); invisible(gc())
  }
  reg <- buildRegistry(discovered)
  if (!identical(reg$id, POPS$id) || !identical(reg$pattern, POPS$pattern) || !identical(reg$label, POPS$label)
      || !identical(reg$class, POPS$class)) {
    stop("run_atlas_r460.R's registry rules give other populations than provenance.json", call. = FALSE)
  }
  cat("POMC count sums (e9, i23) per animal:\n")
  print(do.call(rbind, pomc))
  pbLine <- if (is.null(pb)) "not run" else sprintf("%d of %d population x animal count columns differ", mismatches, nrow(POPS) * length(SAMPLES))
  cat("pseudobulk reconciliation:", pbLine, "\n")
  if (!is.null(pb) && mismatches > 0L) stop("Count sums differ from the pseudobulk files", call. = FALSE)

  kv <- c(
    generator = "scripts/macaque-atlas/aggregate_atlas.R", generator_sha256 = sha256File(SCRIPT),
    registry_rules = "data/raw/scripts/run_atlas_r460.R buildRegistry (copied)",
    r_version = runtime[["r"]], seuratobject_version = runtime[["SeuratObject"]], matrix_version = runtime[["Matrix"]],
    data_table_version = runtime[["data.table"]], jsonlite_version = runtime[["jsonlite"]], openssl_version = runtime[["openssl"]],
    assay = PROV$object$assay, layer = PROV$object$layer, label_column = LABEL_COLUMN,
    label_normalisation = "tolower(trimws(label)); neuronal ^code([:_]|$), non-neuronal exact label",
    detected = "raw count >= 1",
    value = "ln(1 + 10000 * count / nucleus total); log sum over detected nuclei",
    nucleus_total = "column sum of the counts layer over every feature (not nCount_RNA)",
    features = as.character(PROV$object$features), features_sha256 = PROV$object$featuresSha256,
    populations = as.character(nrow(POPS)),
    pseudobulk_reconciliation = pbLine,
    setNames(INPUTS$sha256, paste0("input_sha256_", INPUTS$file)),
    setNames(unname(outputs), paste0("output_content_sha256_", names(outputs))))
  writeKV(kv, file.path(target, "AGGREGATE_provenance.tsv"))
  writeLinesLF(c("generator: scripts/macaque-atlas/aggregate_atlas.R", "", capture.output(print(sessionInfo()))),
               file.path(target, "sessionInfo.txt"))
  outputs
}

# -------- Main --------
## --check: the content SHA-256 of every rebuilt output against --out and the pins.
checkOutputs <- function(rebuilt) {
  pinned <- unlist(PROV$aggregation$outputs)
  if (length(pinned) && !setequal(names(pinned), names(rebuilt))) return("the pinned outputs name other files")
  differ <- character()
  for (f in names(rebuilt)) {
    existing <- file.path(OUT, f)
    if (!file.exists(existing)) differ <- c(differ, paste0(f, " (absent from --out)"))
    else if (!identical(sha256Content(existing), rebuilt[[f]])) differ <- c(differ, paste0(f, " (differs from --out)"))
    if (length(pinned) && !identical(unname(pinned[f]), rebuilt[[f]])) differ <- c(differ, paste0(f, " (differs from the pin)"))
  }
  if (!length(pinned)) cat("provenance.json pins no aggregate outputs yet; compared with --out only\n")
  differ
}

main <- function() {
  t0 <- Sys.time()
  verifyInputs()
  pb <- if (nzchar(PB_DIR)) readPseudobulk(PB_DIR) else NULL
  if (CHECK) {
    scratch <- tempfile("macaque-aggregates-")
    differ <- tryCatch(checkOutputs(run(scratch, pb)), finally = unlink(scratch, recursive = TRUE))
    if (length(differ)) {
      cat("CHECK FAILED:\n", paste0("  ", differ, "\n"), sep = "")
      return(1L)
    }
    cat(sprintf("check passed: every output reproduces its content SHA-256 (%s)\n", elapsed(t0)))
    return(0L)
  }
  if (dir.exists(OUT) && length(list.files(OUT, all.files = TRUE, no.. = TRUE))) stop("--out must be absent or empty", call. = FALSE)
  stage <- paste0(OUT, ".partial")
  unlink(stage, recursive = TRUE)
  run(stage, pb)
  unlink(OUT, recursive = TRUE)
  if (!file.rename(stage, OUT)) stop("could not move the aggregates into place", call. = FALSE)
  cat(sprintf("aggregates written (%s)\n", elapsed(t0)))
  0L
}

quit(status = main())
