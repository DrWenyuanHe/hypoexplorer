# Pinned producer closure (PLAN.md, amendment 1). Loaded via R_PROFILE_USER.
.libPaths("C:/Github Projects/MONKEYBRAIN/.tmp/oxt-avp-intake/runtime/library")
stopifnot(as.character(getRversion()) == "4.6.0",
          normalizePath(.libPaths()[1]) == normalizePath("C:/Github Projects/MONKEYBRAIN/.tmp/oxt-avp-intake/runtime/library"))
for (category in c("LC_COLLATE", "LC_CTYPE", "LC_MONETARY", "LC_TIME")) {
  stopifnot(nzchar(Sys.setlocale(category, "English_Canada.utf8")))
}
Sys.setenv(TZ = "America/Toronto")
setHook(packageEvent("edgeR", "onLoad"), function(...) stopifnot(as.character(packageVersion("edgeR")) == "4.10.1"))
setHook(packageEvent("limma", "onLoad"), function(...) stopifnot(as.character(packageVersion("limma")) == "3.68.4"))
