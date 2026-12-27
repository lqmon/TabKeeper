# Release checklist

Releases are manual and unsigned for v1. The app never checks for updates; people download new versions themselves.

## 1. Prepare

- [ ] `main` is green in CI on all three OSes.
- [ ] Bump the version in all these places (they must match; the release workflow checks):
  - `apps/desktop/src-tauri/Cargo.toml` (`version`)
  - `apps/desktop/src-tauri/tauri.conf.json` (`version`)
  - `apps/desktop/package.json`, `extension/package.json` and `editor-extension/package.json` (`version`; the extension manifest takes it from here)
- [ ] Write `releases/v<version>/NOTES.md`. It becomes the text of the GitHub release. Group the files by use, as 0.3.0 does. Later changes to it on `main` update the release by themselves (`release-page.yml`).
- [ ] If the protocol changed: `protocol` bumped where needed, fixtures regenerated (`pnpm --filter @tabkeeper/shared fixtures:write`), `docs/protocol.md` updated.
- [ ] If the database changed: a new `db/sql/00N_*.sql` migration (never edit a shipped one), and `migrations::tests` still pass from every prior version.
- [ ] `docs/decisions.md` has an entry for each new decision; README status, usage and limitations are true.

## 2. Verify locally

```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm test
pnpm --filter @tabkeeper/extension test:e2e
pnpm --filter @tabkeeper/desktop screenshots
```

Look at the screenshots in `apps/desktop/test-results/screens/`. If the UI changed, refresh `docs/screenshots/` (1280 px wide JPEG, quality ~82; for example `sips -Z 1280 -s format jpeg -s formatOptions 82 in.png --out out.jpg` on macOS).

## 3. Build

Push the tag `v<version>`. `.github/workflows/release.yml` builds everything on all three systems and puts it in a **draft** GitHub release with `SHA256SUMS`. Nobody else sees a draft.

CI also builds everything on every push to `main`, for testing (Actions → CI → Artifacts; downloading needs a GitHub account):

| Artifact | Contents |
| --- | --- |
| `tabkeeper-macOS` | `TabKeeper_<version>_universal.dmg` (Apple Silicon and Intel) |
| `tabkeeper-Windows` | `TabKeeper_<version>_x64_en-US.msi`, `TabKeeper_<version>_x64-setup.exe` |
| `tabkeeper-Linux` | `TabKeeper_<version>_amd64.deb`, `TabKeeper_<version>_amd64.AppImage` |
| `tabkeeper-extension` | `tabkeeper-extension-<version>-chrome.zip`, `-firefox.zip`, `-sources.zip`, and the editor extension `tabkeeper-vscode.vsix` |

Locally, `pnpm build` produces the installers for the current OS in `apps/desktop/src-tauri/target/release/bundle/` (on a Mac, `pnpm build:mac` makes the universal `.dmg` in `target/universal-apple-darwin/release/bundle/dmg/`), `pnpm package:ext` the extension zips in `extension/.output/`, and `pnpm package:editor` the editor extension in `editor-extension/dist/tabkeeper-vscode.vsix`.

## 4. Manual checks on real hardware

Run the README's [manual test checklist](../README.md#manual-test-checklist) on at least one machine per OS with the built installers (not `pnpm dev`): install, pair, the 7-tab restart scenario, tray, shortcuts, apps, export/import/delete, uninstall.

## 5. Publish

- [ ] If you sign with a Developer ID and the hardened runtime, add the `com.apple.security.automation.apple-events` entitlement, or reading browsers without the extension stops working (decisions.md D51).
- [ ] Open the draft under Releases on GitHub, check that every file is there, and press **Publish release**. Edit the draft that is there; "Draft a new release" makes an empty one.
- [ ] Add a row to `releases/README.md`. From 0.3.0 on, the installers live only in the GitHub release: a new set of about 200 MB in the repository for every version would make each clone slower.
- [ ] Optional: submit `tabkeeper-extension-<version>-firefox.zip` (with the sources zip) to addons.mozilla.org for signing, and the Chrome zip to the Chrome Web Store. Store review is outside this checklist.

## The website

`.github/workflows/pages.yml` publishes `website/` to GitHub Pages on every push to `main` that changes it. It skips itself while the repository is private, because the download links point into the repository.

- [ ] Once: make the repository public, then set Settings › Pages › Source to "GitHub Actions" and run the Website workflow by hand from the Actions tab. The address is `https://lqmon.github.io/TabKeeper/`.
- [ ] After a release, update the version and the download links in `website/index.html`.

## Signing (later)

Builds are unsigned because CI must not need secrets. Signing and notarization (Apple Developer ID, a Windows code-signing certificate) can be added as a separate, secret-holding release workflow without changing the CI workflow.
