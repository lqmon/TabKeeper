# Session file fixtures

Used by `core::session_files` tests.

- `chromium-Session_13440977194240920`: written by Chromium 147 (Chrome for Testing, from Playwright) in a throwaway profile, with three pages from a local server (`http://127.0.0.1:4199/alpha.html`, `beta.html`, `gamma.html`) opened from the command line. Copied from `<profile>/Default/Sessions/` while it ran. No personal data.
- `firefox-recovery.jsonlz4`: a hand-written session (two windows, a closed window, back/forward entries, a pinned tab) padded with repeated text, compressed with the `lz4` command-line tool and rewrapped as Mozilla's `mozLz40\0` + size + block.
