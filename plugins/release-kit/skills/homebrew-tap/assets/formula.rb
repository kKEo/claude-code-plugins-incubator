# The Homebrew formula for TOOL. This copy is the source: the Release workflow (homebrew.sh) fills in the
# release's url and sha256, adds the bottle block and pushes the result to OWNER/homebrew-tap.
# Change the formula here, never in the tap: the next release overwrites the tap.
#
# ADAPT: replace TOOL (the formula, archive and binary name) and OWNER/REPO everywhere in this file.
# ADAPT: the class name is the formula's file name in CamelCase (my-tool.rb -> MyTool).
class Tool < Formula
  desc "ADAPT: one line, no leading article, no trailing full stop, under 80 characters"
  # ADAPT: the project's page.
  homepage "https://github.com/OWNER/REPO"
  # Placeholders: homebrew.sh replaces these two lines at every release.
  url "https://github.com/OWNER/REPO/releases/download/v0.0.0/TOOL-0.0.0.tar.gz"
  sha256 "0000000000000000000000000000000000000000000000000000000000000000"

  livecheck do
    url :stable
    strategy :github_latest
  end

  # ADAPT: what the prebuilt binaries in the archive need. Drop both lines for a universal build.
  depends_on arch: :arm64
  depends_on macos: :sonoma

  def install
    # ADAPT: the archive unpacks into one folder, and Homebrew is already inside it.
    bin.install "bin/TOOL"
    doc.install "README.md"
  end

  # ADAPT or delete: a background service started with `brew services start TOOL`.
  # service do
  #   run opt_bin/"TOOLd"
  #   keep_alive true
  #   log_path var/"log/TOOL.log"
  #   error_log_path var/"log/TOOL.log"
  # end

  test do
    # The version check is what catches a formula that points at the wrong archive.
    assert_equal version.to_s, shell_output("#{bin}/TOOL --version").strip
  end
end
