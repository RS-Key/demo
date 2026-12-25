<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (C) 2026 RS-Key contributors -->

# RS-Key WebAuthn Playground

A browser tool for creating test passkeys, verifying assertions and inspecting WebAuthn messages.
Use a platform authenticator, a phone or a compatible security key. An [RS-Key emulator](https://github.com/TheMaxMur/RS-Key/tree/main/tools/emu)
attached to the OS as a USB device follows the same browser flow. The site has no USB bridge.

## Try it locally

Use Node.js 24.12 or newer. [The version file](.nvmrc) pins the CI runtime.

```sh
npm ci --ignore-scripts
npm run dev
```

Open [localhost:4821](http://localhost:4821/) in a browser. Use the hostname, not a file URL
or a numeric IP. The server listens on loopback. Run `npm run build` after edits and refresh,
or use `npm run preview` to serve an existing build. Set `PORT` to change the port.

1. In **Playground**, keep the generated username or enter your own test name. Select **Create
   passkey** and follow the browser prompt.
2. The new passkey is selected for you. Choose **Authenticate** to verify its signature.
   On a return visit, select any saved passkey or let your device choose a discoverable one.
3. Read the result below the two steps. **Open inspector** shows the request, response and
   individual checks. **Start over** resets the form and keeps the saved public keys.

**Advanced settings** opens separate registration and authentication options on the same
page. Each step has its own user verification policy, extensions, request preview and JSON
editor. Collapsing settings or visiting Inspector keeps your edits active until you reset
the form or reload. Expand **Registered credentials** to manage saved public keys.

## Touchscreen board

A 3D model of the Waveshare RP2350-Touch-LCD-2.8 hangs next to the forms. Select it to bring the
display closer and start an emulator with real RS-Key firmware. Nothing of the emulator loads
before that. The page gets the latest stable release for this display from the web flasher.

While the board is open, the emulated key answers the passkey requests of this page in place of
your browser. Touch the display to answer. Hold the blue button to approve a sign-in. To use user
verification, first set a PIN on the display under **Settings**, **Security**, **Set FIDO PIN**.
The emulated key gives no output for extensions other than `credProps`, and has no autofill.
**RESET** restarts the board and **BAT_PWR** works as on the board. **BOOT** only moves.
A press on the body tilts the board a little.

**Close** or Escape stops the emulator, puts the board back and returns the requests to your
browser. The key and its firmware stay in this browser for the next visit. Only one tab can run
the emulator.

A link can name a build, as the web flasher does: `?release=v0.5.0` or `?preview=49474697139:1`.
The emulator then opens at once with that build. It needs v0.4.11 or later.

The touchscreen needs a pointer. The buttons and **Close** also work from the keyboard. Without
WebGL 2 the board is left out and the forms use the full width.

On the other pages the board moves next to the title. Select it there to go back to the emulator.

When the system asks for reduced motion, the page does not load the 3D model. It shows still
pictures of the board and changes between them at once. The board then stays in the Playground. The screen and the buttons still work.

## Tools

- **Registration settings** include presets for hardware keys, passwordless sign-in, resident keys, UV,
  attestation and ML-DSA. Choose algorithms in preference order. The first matching choice
  is up to the browser and authenticator.
- **Authentication settings** accept an allow list with transports. Leave it empty to discover a
  credential. A matching local public key is still needed. For conditional mediation, start
  a discoverable request and focus the autofill field. Cancel to leave the pending request.
- **Registered credentials** stores public keys, account identifiers, flags, counters and timestamps in
  IndexedDB. Export before switching profiles. Import accepts this app’s versioned public
  records for the same RP and rejects duplicates atomically. Removing records leaves
  passkeys on the device or in the password manager.
- **Inspector** lists the last 12 operations in this tab, newest first. Select a row or use
  the arrow keys to compare events. Open sections and data formats carry over when available.
  Explore client data, authenticator flags,
  COSE keys, signatures, attestation and extension outputs as JSON, hex, Base64URL or CBOR
  diagnostic notation where applicable. Binary offsets start at zero and end inclusively.
- **Compatibility** probes browser features and runs local sign/verify tests with disposable
  keys. A working verifier says nothing about which algorithms the browser will pass to a key.
  A browser or OS can filter a request before the authenticator sees it.

Both editors accept the inner `publicKey` object as JSON with unpadded Base64URL for byte
fields. Editing JSON switches the request source. Returning to fields discards those edits.
Every submitted challenge is consumed, including cancelled attempts. A random replacement
is generated automatically.

For PRF, enable the extension at registration and supply a first input when authenticating.
For largeBlob, request storage during registration, then select that credential and choose
**write** or **read** on separate assertions. Writing replaces existing blob data. The browser
may ignore extensions or limit results. A missing output is inconclusive.

## Security and privacy

Use disposable accounts and test keys. There is **no trusted server boundary**. Scripts and
local data share the browser origin. A local success cannot authorize a session or prove a
user’s identity to a remote service. The browser or OS handles PINs and user verification.
Passkey providers may sync credentials independently.

The application calls native WebAuthn and Web Crypto. It sends no ceremony data to a backend.
Scripts, fonts, icons and verifier libraries ship with the static build. A restrictive CSP
blocks network APIs and third-party scripts on the page. The emulator runs in a worker. Only this
worker uses the network. It asks `rskey.fob.wtf` for firmware, which comes from
`rskey-assets.cofob.dev`, and checks its SHA-256.

The emulated key has no secure hardware. Its private keys and PIN data are in IndexedDB without
protection. Use it for test accounts only. The RP ID is pinned to the current hostname.
The production host is `demo.rskey.dev`. IndexedDB is origin-specific, including the port.
Avoid sharing an origin with untrusted projects.

The verifier checks the ceremony type, challenge, exact origin, RP ID hash, presence, UV policy,
credential binding, backup flags and user handle. For sign-in it verifies the signature over
the original authenticator data concatenated with SHA-256 of the original client data.
Two zero counters are valid. A counter that fails to advance produces a warning.
Registration handles `none` and `packed` statements, including self-attestation and supported
X.509 leaf signatures. No certificate path or manufacturer trust is established. Unsupported
formats can be inspected but do not create a verified record.

The default report excludes raw messages, account and credential identifiers, certificates,
PRF results and browser exception text. Review browser information before posting an issue.
Full operation and credential exports contain identifying information. PRF results are held
only for the latest operation and require an explicit reveal. Reloading clears session history.
**Clear local data** removes saved credentials, used challenge hashes, the emulated key and session
results in this tab. Close other tabs to discard copies held in memory.

## Build and test

```sh
npx playwright install chromium
npm run check
```

`npm run check` runs Biome, strict TypeScript, unit and protocol tests, the production build
and Chromium integration tests. To use an installed Chrome, run `CHROME_CHANNEL=chrome npm run check`.
Playwright serves the build on localhost:4822. Its CDP virtual authenticator exercises
registration, assertions, local persistence, PRF, largeBlob, cancellation and exports.
The emulator tests use an empty firmware image and no network. To test the released firmware, run
`LIVE_FIRMWARE=1 npx playwright test emulator`.
These tests do not establish interoperability with physical devices. For manual checks,
repeat both Playground steps and the relevant presets with a dedicated test device and record the browser,
OS, transport and redacted report. Avoid using personal credentials.

## Pre-commit checks

Install [Betterleaks 2.0.3](https://github.com/betterleaks/betterleaks/releases/tag/v2.0.3)
on your PATH. `npm ci --ignore-scripts` supplies Biome. Enable the hook once per clone.

```sh
git config --local core.hooksPath .githooks
git hook run pre-commit
```

The [hook](.githooks/pre-commit) runs Betterleaks, Git whitespace checks and Biome
on the staged snapshot. It works offline and leaves unstaged edits alone.

On pull requests, before publishing and every Monday at 04:37 UTC,
[repository checks](.github/workflows/security.yml) scan Git history and run
`npm run audit:deps`. The audit queries the npm registry using the lockfile,
including development dependencies. Findings of moderate severity or higher fail the job.
Scheduled and manual checks run independently of Pages deployment.

## Implementation and limits

The UI uses TypeScript DOM modules, the RS-Key landing page styles and local assets.
[Developer notes](DEVELOPING.md) cover the request and verification pipeline.
The inspector handles definite-length WebAuthn CBOR, not arbitrary CBOR or raw CTAP traffic.
Enterprise attestation is subject to browser policy. The tool does not verify attestation
chains, deploy trust roots, perform hardware administration or implement draft composite
signature schemes.

## License

[AGPL-3.0-only](LICENSE). The logo and the board model come from the RS-Key landing page.
The board is drawn with [three.js](https://threejs.org/).
[Geist](static/assets/fonts/geist-LICENSE.txt) and [Geist Mono](static/assets/fonts/geist-mono-LICENSE.txt)
are distributed under the SIL Open Font License 1.1. The build includes notices for bundled libraries.
