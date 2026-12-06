# Reading tabs without the extension on Windows and Linux

Research notes, December 2026. On macOS the app reads Safari and Chromium browsers through Apple Events (D51). Option 1 below is now built for Windows (D52: Chrome, Edge, Brave, Vivaldi, Opera, Firefox). Linux, and Firefox on macOS, still need the extension; option 1 would cover them with only new profile paths. These are the options found, best first.

## 1. Read the browser's own session files (built for Windows, D52)

Every browser already writes its open tabs to disk so it can restore them. TabKeeper could read those files, without touching the browser and without any permission prompt.

- **Firefox**: `sessionstore-backups/recovery.jsonlz4` in the profile folder. It is JSON compressed with Mozilla's LZ4 variant (a small header plus an LZ4 block). It holds every window and tab of the running session and is rewritten when tabs change, at most every 15 seconds by default (`browser.sessionstore.interval`). Users report the file sometimes going stale, so it needs a freshness check. Firefox has no other outside way to list tabs, so this would be its only extension-free route on any OS, macOS included.
- **Chrome, Edge, Brave, Vivaldi, Opera**: the `Sessions` folder in the profile holds `Session_<time>` and `Tabs_<time>` files (Chromium 86 and later; older versions used `Current Session`). They are Chromium's undocumented SNSS format: a log of commands (open tab, navigate, close…) that has to be replayed to get the current state. Several open-source parsers exist (Python, Go, C, Rust), and forensic tools read it, but the format can change between versions with no notice.

Fits TabKeeper well: read-only, local, no browser changes, and it gives URLs and titles. Costs: a parser per format, kept up to date; tab groups, pinned state and window layout only as far as the files record them; incognito tabs never appear (which matches TabKeeper's default). A relaunch is detected by the browser's process ID changing, as on macOS. New dependencies would be an LZ4 decoder (for Firefox) and our own SNSS reader; both need entries in `decisions.md`.

## 2. Accessibility APIs (UI Automation on Windows, AT-SPI on Linux)

The same idea as the macOS document reader. Since Chrome 138, Chromium browsers on Windows support UI Automation natively. In practice, scripts and forum reports show the active tab's URL can be read reliably, but not every tab's URL: other tabs expose only their titles, and first reads often fail. On Linux, Chrome exposes its full accessibility tree only when started with `--force-renderer-accessibility` or when a screen reader is running. Good enough for "which tab is in front", not for a full tab list. Not recommended as the main path.

## 3. Remote debugging port (DevTools protocol)

`--remote-debugging-port` lists every tab with its URL. Since Chrome 136 it is ignored for the default profile and only works with a separate `--user-data-dir`, because infostealers abused it to take cookies. It also gives any local program full control of the browser. Not suitable.

## 4. Install the extension for the user (policy)

Not extension-free, but removes the manual "Load unpacked" step. Chrome and Edge read `ExtensionSettings` / `ExtensionInstallForcelist` policies from the registry (Windows) or `/etc/opt/chrome/policies/managed/*.json` (Linux), pointing at a self-hosted `.crx` and update manifest. Needs admin rights, shows the browser as "managed by your organization", and needs the extension packaged and signed as a `.crx`. Firefox has a similar `policies.json`. Useful for companies, too heavy for personal installs. The simpler fix is publishing to the stores.

## Recommendation

Option 1 is built for Windows. Next: the same readers on Linux (`~/.mozilla/firefox`, `~/.config/google-chrome` and relatives) and for Firefox on macOS, which only need the profile paths and a way to find the browser's process. Keep the extension as the better option: it restores windows, groups and pins, and sees tab changes the moment they happen.

What was learned building it: a real Chromium 147 file matched the command ids above; it wrote each tab before its page title loaded and hadn't added the title 40 seconds later, so a tab may show by its address.

## Sources

- Chromium SNSS session files: [chromium-snss-parse](https://awesome.ecosyste.ms/projects/github.com%2Finstance01%2Fchromium-snss-parse), [chrome-session-dump](https://awesome.ecosyste.ms/projects/github.com%2Flemnos%2Fchrome-session-dump), [chromium-session (PyPI)](https://pypi.org/project/chromium-session/), [ccl_chromium_reader](https://github.com/cclgroupltd/ccl_chromium_reader), [files moved to a Sessions folder in Chromium 86+](https://groups.google.com/a/chromium.org/g/chromium-discuss/c/O33rONHw-g0)
- Firefox session store: [Mozilla support: when is session information saved?](https://support.mozilla.org/de/questions/1392589), [Mozilla support: recovery.jsonlz4 not updating](https://support.mozilla.org/en-US/questions/1253526), [Bugzilla 1808407](https://bugzilla.mozilla.org/show_bug.cgi?id=1808407)
- UI Automation: [Native UI Automation for Windows in Chromium](https://developer.chrome.com/blog/windows-uia-support-update), [Microsoft Q&A: detecting Chrome's URL](https://learn.microsoft.com/en-us/answers/questions/494433/automationelement-to-detect-chrome-url-is-not-cons), [AutoHotkey: Firefox/Chrome tab names](https://www.autohotkey.com/boards/viewtopic.php?p=330346)
- AT-SPI: [Chromium accessibility: tree only with --force-renderer-accessibility](https://groups.google.com/a/chromium.org/g/chromium-accessibility/c/pKcWVkJnkzU)
- Remote debugging: [Changes to remote debugging switches (Chrome 136)](https://developer.chrome.com/blog/remote-debugging-port)
- Extension policies: [Chrome extension policies, Windows](https://support.google.com/chrome/a/answer/7532015), [Linux](https://support.google.com/chrome/a/answer/7517525?hl=en), [ExtensionSettings](https://support.google.com/chrome/a/answer/9867568)
