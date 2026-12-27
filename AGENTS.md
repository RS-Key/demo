<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (C) 2026 RS-Key contributors -->

# Working on the RS-Key WebAuthn Playground

Read [README.md](README.md) for user-visible behavior and [DEVELOPING.md](DEVELOPING.md)
for the protocol references and extension points. This repository owns the static demo
at `demo.rskey.dev`. Keep changes local unless the user asks for a commit, push or release.

## Start here

Use the Node version in [.nvmrc](.nvmrc). Install with `npm ci --ignore-scripts`.
Run `npm run dev`, then open [localhost:4821](http://localhost:4821/). Use the hostname
consistently. The RP ID is the hostname and IndexedDB is scoped to the origin, including
the port. Rebuild with `npm run build` and refresh after edits. Reload clears event history.

| Change | Read first | Check |
| --- | --- | --- |
| Routes, navigation, layout | [app.ts](src/app.ts), [index.html](index.html), [styles.css](src/styles.css) | Hash links, keyboard focus, both themes |
| Form fields or advanced JSON | [playground.ts](src/playground.ts), [editor.ts](src/editor.ts), [picker.ts](src/picker.ts), [request.ts](src/request.ts) | Actual submitted request and editor state after cancellation |
| Browser operation or storage | [session.ts](src/session.ts), [storage.ts](src/storage.ts), [vault.ts](src/vault.ts) | Replay, cancellation, reload, duplicate import and clear |
| Wire bytes or verification | [bytes.ts](src/bytes.ts), [protocol.ts](src/protocol.ts), [verify.ts](src/verify.ts), [algorithms.ts](src/algorithms.ts) | Valid fixture and a failure for the exact check changed |
| Emulator or firmware download | [emulator.ts](src/emulator.ts), [emulator.worker.ts](src/emulator.worker.ts), [firmware.ts](src/firmware.ts), [hooks.ts](src/hooks.ts) | Nothing loads before a click, native calls after closing, `LIVE_FIRMWARE=1` test |
| Event history, diagnostics or exports | [history.ts](src/history.ts), [inspector.ts](src/inspector.ts), [compat.ts](src/compat.ts) | Selected operation, redaction and downloaded JSON |

## Working discipline

- **Define the observable result.** Trace the public entry point to its owner
  and callers. State assumptions that affect the outcome. Resolve ambiguity
  about compatibility, data loss or permissions before changing behavior.
- **Keep the diff surgical.** Check the working tree first. Preserve unrelated
  edits. Separate refactoring from behavior changes. For a shared contract,
  check every reader and writer, including older persisted data.
- **Prove the fix.** Start with the smallest failing case through the affected
  interface. Read the assertion and confirm it fails for the reported reason.
  Keep a regression test that fails if the fix is removed. For a new guard,
  pass a deliberately bad input through the command or CI step that calls it.
- **Report evidence.** Match the relevant CI checks. Give the commands, results
  and untested cases. Distinguish a build from a runtime test. Keep changes
  local unless the maintainer explicitly requests a commit, push or release.

## Code style

- **KISS and YAGNI.** Use the smallest change that covers the whole contract,
  including errors, cancellation and cleanup. Use existing idioms. Add a
  configuration option or abstraction only when a current caller needs it.
- **DRY.** Give each shared rule, limit and status mapping one owner. Use
  domain names and units for constants. Derive expected test values
  from the contract so the same bug cannot change both sides of a test.
- **Model state explicitly.** Use typed values for decisions. Translate them
  into labels and colors at the UI boundary. Test invalid transitions and
  late replies when an operation can be cancelled or retried.
- **Make effects visible.** Keep parsing, validation and formatting free of
  writes and network calls. Name operations that change state. Preserve the
  cause of an error and test any intentional fallback.
- **Keep modules focused.** Put a new editor, codec or screen beside its
  peers. Explain a constraint or design decision in at most three lines
  per comment. Move longer explanations into the relevant guide.
- **Justify dependencies.** Check the license, build hooks and lockfile impact.
  Preserve attribution and follow nearby SPDX headers for new source files.

## Keep the trust boundary visible

- Keep the form, JSON editor and submitted WebAuthn request in sync. Cover
  one change in the editor followed by a cancelled operation. Check both the
  next submitted request and what the event export reveals.
- Use disposable accounts. Leave PIN entry and user verification to the browser and
  authenticator. The app has no server session, hardware bridge or authority to grant access.
- Keep the page self-contained. Preserve the CSP in `index.html`, including
  `connect-src 'none'`. Bundle scripts, fonts and icons locally. Use relative asset paths.
  Only the emulator worker uses the network and WebAssembly. It loads after the board opens,
  and asks only the flasher API for firmware. Never commit firmware images.
- Treat requests, responses, imports and browser errors as untrusted. Validate at
  the boundary. Render text with [ui.ts](src/ui.ts) DOM helpers. Avoid HTML injection.
- Keep one operation in flight. Reserve the challenge before handing control to the
  browser. Cancellation and timeout must leave the challenge spent and restore the form.
- Preserve the original signed bytes. Check origin, RP ID, challenge, credential binding
  and verification policy before updating storage. Failed or unsupported verification
  must leave existing records and counters intact. Preserve atomic imports.
- Distinguish a returned credential, a verified signature and trusted attestation.
  A browser capability probe or local algorithm test cannot establish device support.
  Describe ignored extension outputs as inconclusive.
- Keep PRF results out of storage, diagnostics, exports, logs and fixtures. Retain them
  only for the latest in-memory operation, behind explicit reveal. Hide them again
  when switching events. Review both full and redacted exports when adding fields.
- Never commit captured credentials, personal identifiers, browser traces, local reports,
  generated `dist/` or `node_modules/`. Use synthetic fixtures in tests.

## Interface conventions

Write the interface and documentation in English. Use the existing Geist fonts, theme
variables and SVG symbols. Keep the two Playground steps together and preserve independent
editor values across routes. Test trigger clicks, outside clicks, Escape and arrow keys
when changing pickers. In Inspector keep the selected event visible and retain shared
open sections and formats when switching events.

Check changed screens at 320, 390, 800 and 1440 px in both themes. Include keyboard-only
navigation, visible focus, reduced motion and long data. For UI regressions add a focused
case in [flow.spec.ts](tests/flow.spec.ts). For protocol regressions use
[verification.test.ts](tests/verification.test.ts) and check which assertion failed.

## Checks and delivery

1. Enable the [pre-commit hook](README.md#pre-commit-checks). It scans a temporary
   snapshot of the Git index. Fix findings at the source. Keep real secrets out of
   reproduction steps and preserve unrelated staged and unstaged edits.
2. Run `npm run check` before handing off changes. It covers Biome, strict TypeScript,
   unit tests, the production build and Playwright. Install Chromium with
   `npx playwright install chromium` or use `CHROME_CHANNEL=chrome npm run check`.
   The test server uses port 4822. Report any unverified paths and distinguish
   the CDP virtual authenticator from physical hardware.
3. For dependency changes, explain the need, pin the direct version and update
   `package-lock.json`. Run `npm run audit:deps` and inspect the generated license
   notices. Review individual upgrades. Avoid blanket automatic fixes.
4. For workflow changes, run `actionlint .github/workflows/*.yml`. Keep external
   actions pinned to commit SHAs and downloaded tools verified by SHA-256. Only the
   deploy job needs Pages write access. Weekly checks must run without a deployment.
5. Update the matching README or developer notes when behavior or setup changes.
   Add the neighboring SPDX header to new source files. Keep `CLAUDE.md` and
   `CODEX.md` as pointers to this guide. Never change DNS, Pages settings or
   publish builds without explicit authorization.
