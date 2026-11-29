# Export the per-spot HYPOMAP Visium data behind the interactive section maps
# (scripts/build_visium_maps.mts).
#
#   Rscript scripts/export_visium_spots.R <humanHYPOMAP_spatial.rds> <out-dir>
#
# The builder runs this from `--from <rds>`; it can also be run by hand. Needs
# Seurat (VisiumV1 images), SeuratObject and Matrix. The output is integers and
# rounded positions, so the builder can check it against the retained donor x
# region counts (data/expression/visium/counts.tsv.gz) without trusting it.
#
# Spots are written in the maps' geometry order: sections in the authors'
# anterior-to-posterior order (Section 1-9, as in render_visium_sections.R), then
# array row, then array column. Positions use the section images' frames: each
# section cropped to its spots plus a 3% margin and scaled so the longer side is
# 560 px; a position is in quarter pixels from the frame's top-left corner.
#
# Writes to <out-dir>:
#   frames.tsv  section, width, height, spots, disc radius in px (1.25 x the
#               spot spacing across, as in the section images)
#   spots.tsv   section, x4, y4, region (authors' grouped regional cluster),
#               library (the spot's summed counts), in geometry order
#   genes.tsv   gene symbols, in the object's panel order
#   p.bin, i.bin, x.bin
#               the counts as a compressed sparse column matrix with one column
#               per gene: column pointers (genes + 1), spot indices (0-based, in
#               geometry order) and counts, each little-endian int32
# Capture-area names, barcodes and donors are not written.
suppressPackageStartupMessages({ library(SeuratObject); library(Seurat); library(Matrix) })

args <- commandArgs(trailingOnly = TRUE)
stopifnot(length(args) == 2)
obj <- readRDS(args[[1]])
out <- args[[2]]
dir.create(out, recursive = TRUE, showWarnings = FALSE)
ORDER <- c("slice5A", "sliceC1A", "slice6B", "sliceB1B", "slice2B", "slice4B", "slice7A", "slice3A", "slice8B")
stopifnot(setequal(ORDER, Images(obj)))
LONG_SIDE <- 560
MARGIN <- 0.03
SPOT_FACTOR <- 1.25

counts <- GetAssayData(obj, assay = "Spatial", layer = "counts")
stopifnot(inherits(counts, "dgCMatrix"), all(counts@x == round(counts@x)), all(counts@x >= 0), max(counts@x) < 2^31)
region_of <- as.character(obj$regional_clusters_grouped)
names(region_of) <- colnames(obj)
library_size <- Matrix::colSums(counts)

frames <- character()
spots <- character()
geometry <- character()
for (n in seq_along(ORDER)) {
  v <- obj[[ORDER[n]]]
  co <- GetTissueCoordinates(v)
  grid <- v@coordinates[rownames(co), c("row", "col")]
  stopifnot(!anyNA(grid))
  # The frame of render_visium_sections.R, computed the same way.
  spacing <- median(RANN::nn2(co[, c("imagerow", "imagecol")], k = 2)$nn.dists[, 2])
  rr <- range(co$imagerow); cc <- range(co$imagecol)
  pad <- MARGIN * max(diff(rr), diff(cc))
  top <- rr[1] - pad; left <- cc[1] - pad
  scale <- LONG_SIDE / (max(diff(rr), diff(cc)) + 2 * pad)
  height <- round((diff(rr) + 2 * pad) * scale); width <- round((diff(cc) + 2 * pad) * scale)
  radius <- SPOT_FACTOR * spacing * scale / 2
  o <- order(grid$row, grid$col)
  id <- rownames(co)[o]
  x4 <- round((co$imagecol[o] - left) * scale * 4)
  y4 <- round((co$imagerow[o] - top) * scale * 4)
  stopifnot(all(x4 >= 0), all(y4 >= 0), all(x4 <= width * 4), all(y4 <= height * 4))
  frames <- c(frames, sprintf("%d\t%d\t%d\t%d\t%.4f", n, width, height, length(id), radius))
  spots <- c(spots, sprintf("%d\t%d\t%d\t%s\t%.0f", n, x4, y4, region_of[id], library_size[id]))
  geometry <- c(geometry, id)
}
stopifnot(!anyDuplicated(geometry), length(geometry) == ncol(counts))

write_lf <- function(lines, file) {
  con <- file(file.path(out, file), open = "wb")
  writeLines(lines, con, sep = "\n", useBytes = TRUE)
  close(con)
}
write_lf(c("section\twidth\theight\tspots\tradius", frames), "frames.tsv")
write_lf(c("section\tx4\ty4\tregion\tlibrary", spots), "spots.tsv")
write_lf(rownames(counts), "genes.tsv")
cat("geometry written\n")

# One column per gene, rows in geometry order.
by_gene <- as(t(counts[, geometry]), "CsparseMatrix")
rm(counts); invisible(gc())
stopifnot(inherits(by_gene, "dgCMatrix"), ncol(by_gene) == length(rownames(obj)))
write_int <- function(values, file) {
  con <- file(file.path(out, file), open = "wb")
  # In chunks, so a large vector is not converted to integer at once.
  step <- 50e6
  for (start in seq(1, length(values), by = step)) {
    end <- min(length(values), start + step - 1)
    writeBin(as.integer(values[start:end]), con, size = 4, endian = "little")
  }
  close(con)
}
write_int(by_gene@p, "p.bin")
write_int(by_gene@i, "i.bin")
write_int(by_gene@x, "x.bin")
cat(sprintf("%d spots, %d genes, %d nonzero counts\n", nrow(by_gene), ncol(by_gene), length(by_gene@x)))
