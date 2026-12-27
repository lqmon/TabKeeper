#!/usr/bin/env bash
# Makes a GitHub release easy to read: sets its text from releases/<tag>/NOTES.md and gives each file
# a label that says what it is for. File names and links stay the same. Used by the GitHub workflows.
#   GH_TOKEN=... GITHUB_REPOSITORY=owner/name scripts/release-page.sh v0.3.0
set -euo pipefail
tag="$1"

label() {
  case "$1" in
    *.dmg) echo "macOS: Apple Silicon and Intel (.dmg)" ;;
    *-setup.exe) echo "Windows: installer (.exe)" ;;
    *.msi) echo "Windows: installer for managed computers (.msi)" ;;
    *.deb) echo "Linux: Debian, Ubuntu, Mint (.deb)" ;;
    *.AppImage) echo "Linux: any distribution (.AppImage)" ;;
    *-chrome.zip) echo "Browser extension: Chrome, Edge, Brave, Arc, Opera (.zip)" ;;
    *-firefox.zip) echo "Browser extension: Firefox (.zip)" ;;
    *-sources.zip) echo "Browser extension: source code for Firefox's review (.zip)" ;;
    *.vsix) echo "Editor extension: VS Code, Cursor, Windsurf, VSCodium (.vsix)" ;;
    SHA256SUMS) echo "Checksums, to check a download (SHA256SUMS)" ;;
  esac
}

gh release edit "$tag" --repo "$GITHUB_REPOSITORY" --notes-file "releases/$tag/NOTES.md"
gh release view "$tag" --repo "$GITHUB_REPOSITORY" --json assets --jq '.assets[] | "\(.apiUrl)\t\(.name)"' |
  while IFS=$'\t' read -r url name; do
    text="$(label "$name")"
    [ -n "$text" ] || { echo "no label for $name"; continue; }
    gh api --method PATCH "$url" -f label="$text" --silent
    echo "$name: $text"
  done
