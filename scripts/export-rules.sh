# Which tracked files are never exported. Sourced by scripts/package-release.sh (what goes into the archive) and by
# scripts/publish-check.sh (what is checked), so the two cannot disagree. Files that exist only for the tools that built
# the project stay in the repository and out of every archive: the tool's instruction file, its folder (settings,
# shortcuts) and its repository workflow. The project manager's notes (pm/) stay out too. Each name is written with one letter in brackets so that this file, which
# ships, does not contain the names it keeps out.
export_excluded() {
  case "$1" in
    [C]LAUDE.md|*/[C]LAUDE.md) return 0 ;;
    .[c]laude|.[c]laude/*|*/.[c]laude/*) return 0 ;;
    .github/workflows/[c]laude.yml) return 0 ;;
    # the project manager's working notes, at any depth: internal, never published
    pm/*|*/pm/*) return 0 ;;
  esac
  return 1
}
# Files whose text is changed in the exported copy (scripts/export-filter.mjs); the publish check reads them as they are exported.
export_rewritten() {
  case "$1" in
    bench/sets/*.json|scripts/bench-profile-intents-v4.ts) return 0 ;;
  esac
  return 1
}
# The tracked files that are exported, one per line (names with a newline in them are not supported).
exported_files() {
  git -c core.quotepath=false ls-files | while IFS= read -r f; do
    export_excluded "$f" || printf '%s\n' "$f"
  done
}
