# Releases

Built installers and extension packages, one folder per version. Each folder has a `SHA256SUMS` file; check a download with:

```bash
cd releases/v0.1.0
shasum -a 256 -c SHA256SUMS
```

| Version | macOS | Windows | Linux | Extension |
| --- | --- | --- | --- | --- |
| [v0.1.0](v0.1.0/NOTES.md) | [Universal .dmg](v0.1.0/TabKeeper_0.1.0_universal.dmg) (Apple Silicon and Intel, macOS 11+) | From CI (see notes) | From CI (see notes) | [Chrome](v0.1.0/tabkeeper-extension-0.1.0-chrome.zip), [Firefox](v0.1.0/tabkeeper-extension-0.1.0-firefox.zip) |

Builds are unsigned. Install steps and first-launch warnings are in each version's notes and in the main [README](../README.md#install-from-a-build). How these are produced: [`docs/release.md`](../docs/release.md).
