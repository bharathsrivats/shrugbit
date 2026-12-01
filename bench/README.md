# Benchmarks

`sets/` holds the benchmark sets that are fixed by a SHA-256 (`*.sha256` beside each file) and a README for each that states its claim before its first run. `results/` holds what each run recorded, as it came.

A set file is never edited after it is fixed: the repository's copy must keep its recorded hash. Any field in a set file that names the model or tool that wrote the set is removed in the public export only: `scripts/package-release.sh` copies the files out and `scripts/export-filter.mjs` strips such a field from the exported copy, leaving the repository's files byte for byte as they are. The set files carry no such field today. The sets were written by AI agents.
