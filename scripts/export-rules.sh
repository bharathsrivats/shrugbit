# Which tracked files go into the release archive. Sourced by scripts/package-release.sh. Every tracked file is exported; the list
# below is where a file that must stay out of the archive would be named.
export_excluded() {
  case "$1" in
    .DS_Store|*/.DS_Store) return 0 ;;
  esac
  return 1
}
# Files whose text is changed in the exported copy (scripts/export-filter.mjs). None.
export_rewritten() {
  return 1
}
# The tracked files that are exported, one per line (names with a newline in them are not supported).
exported_files() {
  git -c core.quotepath=false ls-files | while IFS= read -r f; do
    export_excluded "$f" || printf '%s\n' "$f"
  done
}
