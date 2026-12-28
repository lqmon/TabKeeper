# Releases

From 0.3.0 on, downloads are on the [GitHub releases page](https://github.com/lqmon/TabKeeper/releases), and this folder keeps only the notes. Older versions are stored here, one folder per version. Each has a `SHA256SUMS` file; check a download with:

```bash
cd releases/v0.2.0
shasum -a 256 -c SHA256SUMS
```

| Version | macOS | Windows | Linux | Extensions |
| --- | --- | --- | --- | --- |
| [v0.5.0](v0.5.0/NOTES.md) | [On GitHub](https://github.com/lqmon/TabKeeper/releases/tag/v0.5.0) | .exe, .msi | .deb, .AppImage | Browsers and editors |
| [v0.4.1](v0.4.1/NOTES.md) | [On GitHub](https://github.com/lqmon/TabKeeper/releases/tag/v0.4.1) | .exe, .msi | .deb, .AppImage | Browsers and editors |
| [v0.4.0](v0.4.0/NOTES.md) | [On GitHub](https://github.com/lqmon/TabKeeper/releases/tag/v0.4.0) | .exe, .msi | .deb, .AppImage | Browsers and editors |
| [v0.3.0](v0.3.0/NOTES.md) | [On GitHub](https://github.com/lqmon/TabKeeper/releases/tag/v0.3.0) | .exe, .msi | .deb, .AppImage | Browsers and editors |
| [v0.2.0](v0.2.0/NOTES.md) | [Universal .dmg](v0.2.0/TabKeeper_0.2.0_universal.dmg) (Apple Silicon and Intel, macOS 11+) | From CI (see notes) | From CI (see notes) | [Chrome](v0.2.0/tabkeeper-extension-0.2.0-chrome.zip), [Firefox](v0.2.0/tabkeeper-extension-0.2.0-firefox.zip), [VS Code and forks](v0.2.0/tabkeeper-vscode-0.2.0.vsix) |
| [v0.1.0](v0.1.0/NOTES.md) | [Universal .dmg](v0.1.0/TabKeeper_0.1.0_universal.dmg) (Apple Silicon and Intel, macOS 11+) | From CI (see notes) | From CI (see notes) | [Chrome](v0.1.0/tabkeeper-extension-0.1.0-chrome.zip), [Firefox](v0.1.0/tabkeeper-extension-0.1.0-firefox.zip) |

Builds are unsigned. Install steps and first-launch warnings are in each version's notes and in the main [README](../README.md#get-started). How these are produced: [`docs/release.md`](../docs/release.md).
