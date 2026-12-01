# Shrugbit as a Homebrew formula, for a tap of the project's own (not homebrew/core). Prepared, not published.
#
# Before use, from the release page: the release archive's address (the same archive install.sh takes, made by
# scripts/package-release.sh) and its SHA-256, in place of OWNER/REPO and the zeros below. The version in the address
# must be package.json's (tests/distribution-files.test.ts checks both).
#
# What installing does: Homebrew downloads the archive and refuses it unless the SHA-256 matches; npm installs exactly
# the packages package-lock.json names, with their install scripts off; then one package script runs, the SQLite module's
# install step, which fetches a prebuilt file that is kept only when its SHA-256 is the one in packaging/native-sha256.txt
# for this computer (with no line there, the module is built from its source, the download switched off); the code is
# built and the build tools removed. Shrugbit itself contacts nothing (scripts/no-telemetry-check.ts).
class Shrugbit < Formula
  desc "Local vault for what AI apps know about you, every read gated and logged"
  homepage "https://github.com/bharathsrivats/shrugbit"
  url "https://github.com/bharathsrivats/shrugbit/releases/download/v0.1.0/shrugbit-0.1.0.tar.gz"
  sha256 "0000000000000000000000000000000000000000000000000000000000000000"
  license "LicenseRef-PolyForm-Strict-1.0.0"

  depends_on "node"

  def install
    system "npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"
    native_sqlite_checked
    system "npm", "run", "build"
    system "npm", "prune", "--omit=dev"
    libexec.install "dist", "node_modules", "package.json", "LICENSE", "NOTICE"
    (bin/"shrugbit").write <<~EOS
      #!/bin/sh
      exec "#{Formula["node"].opt_bin}/node" "#{libexec}/dist/index.js" "$@"
    EOS
  end

  # The SQLite module is loaded into the process that holds the open vault, and its install step checks no checksum.
  # The same rule as install.sh: the line for this package version, platform, processor and Node ABI in
  # packaging/native-sha256.txt, or a build from source with the download switched off; any other file is deleted.
  NATIVE_KEY_JS = 'let v; try { v = require("./node_modules/better-sqlite3/package.json").version } catch { v = require("./package-lock.json").packages["node_modules/better-sqlite3"].version }; [v, process.platform === "linux" && !process.report.getReport().header.glibcVersionRuntime ? "linuxmusl" : process.platform, process.arch, process.versions.modules].join(" ")'.freeze
  NATIVE_DROP = /\A(npm_config_.*(binary_host|mirror|download|prebuild|build_from_source)|npm_config_(platform|arch|target|runtime|libc|disturl|nodedir)\z|prebuild-install_|prebuild_install_|libc\z)/i

  def native_sqlite_checked
    ENV.keys.grep(NATIVE_DROP).each { |k| ENV.delete(k) }
    native = "node_modules/better-sqlite3/build/Release/better_sqlite3.node"
    key = Utils.safe_popen_read(Formula["node"].opt_bin/"node", "-p", NATIVE_KEY_JS).strip
    odie "could not tell which SQLite module this computer needs" unless key.match?(/\A\d\S* [a-z]+ [a-z0-9]+ \d+\z/)
    rows = File.readlines("packaging/native-sha256.txt").reject { |l| l.start_with?("#") }.map(&:split)
    want = rows.find { |r| r.length == 5 && r[0, 4].join(" ") == key && r[4].match?(/\A\h{64}\z/) }&.last
    rm_f native
    if want
      system "npm", "rebuild", "better-sqlite3"
      odie "the SQLite module could not be fetched" unless File.exist?(native)
      got = Digest::SHA256.file(native).hexdigest
      return if got == want

      rm_f native
      odie "the SQLite module received (SHA-256 #{got}) is not the one recorded for #{key} (#{want}); it was deleted"
    else
      ENV["npm_config_build_from_source"] = "true"
      ENV["npm_config_better_sqlite3_binary_host"] = "https://source-build-only.invalid"
      system "npm", "rebuild", "better-sqlite3"
      odie "the SQLite module was not built from its source" unless File.exist?(native)
    end
  end

  def caveats
    <<~EOS
      Start Shrugbit with: shrugbit serve
      Then open http://localhost:3456 in your browser. Your vault lives in ~/.shrugbit unless SHRUGBIT_HOME says otherwise.
    EOS
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/shrugbit --version")
  end
end
