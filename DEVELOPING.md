<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (C) 2026 RS-Key contributors -->

# Extending the playground

## Data flow

[The editor](src/editor.ts) produces the JSON representation of public key options.
[Request validation](src/request.ts) checks the schema and hostname, then converts
Base64URL fields to bytes. [The session controller](src/session.ts) reserves a hash
of the challenge in IndexedDB and allows one browser operation at a time.
The stored hash prevents reuse across tabs until local data is cleared.

[The decoder](src/protocol.ts) consumes the original signed bytes.
[The verifier](src/verify.ts) records separate results for each check.
Only a complete supported result can produce a record for [storage](src/storage.ts).
The inspector consumes the captured operation, including partial results on failure.

[External response imports](src/response.ts) join the in-memory history as read-only events.
They never enter the ceremony or storage paths. Keep them out of reports and signal eligibility.
[Settings links and Playwright files](src/scenario.ts) share a projection of validated options.
Restoring a link validates the reconstructed request and requires an exact round trip through
that projection. Never embed raw user JSON in a URL or a generated script.

## Inspector and guidance

[History](src/history.ts) offers tabs based on the selected operation. Build the visible
panel on demand. Leave sensitive output behind when switching tabs or events. The
[raw viewer](src/inspector-data.ts) remembers the selected field and format.
[Learn](src/learn.ts) uses the same captured bytes and report as the other tabs. Never run
a second ceremony to populate a guide or infer successful verification from an import.

Keep [help topics](src/help.ts) local. Only link to fixed documentation URLs, with
no referrer or opener. File uploads in [the picker](src/files.ts) stay local. Keep size
and protocol validation in the consuming parser.

## Algorithms

1. Check the [IANA COSE registry](https://www.iana.org/assignments/cose/cose.xhtml)
   and the relevant specification. Compare with the authenticator’s returned key.
   Keep the algorithm, key type and curve identifiers distinct.
2. Update [the registry and verifier](src/algorithms.ts). Check the complete key shape
   and encoding. Prefer Web Crypto. For engines without the necessary curves, the
   local verifier uses Noble for ES256K and EdDSA. ML-DSA uses Noble's FIPS 204
   implementation with AKP public keys as specified in [RFC 9964](https://www.rfc-editor.org/rfc/rfc9964.html).
   The [fully specified COSE IDs](https://www.rfc-editor.org/rfc/rfc9864.html)
   share verification parameters with legacy IDs but retain their wire values.
3. Add a disposable local sign/verify probe and both valid and invalid signatures
   in [the protocol suite](tests/verification.test.ts). Keep unsupported paths explicit.
   A successful local probe does not establish support in WebAuthn or a device.

The [composite suites](src/composite.ts) use the provisional IDs in
[draft-ietf-jose-pq-composite-sigs-07](https://www.ietf.org/archive/id/draft-ietf-jose-pq-composite-sigs-07.html)
and the [RFC 10073](https://www.rfc-editor.org/rfc/rfc10073.html) message representative with
empty application context. The AKP key and signature put ML-DSA first. The second component
uses DER ECDSA with an uncompressed point, or Ed25519. Test both components independently.

## Attestation

Follow [WebAuthn registration](https://www.w3.org/TR/webauthn-3/#sctn-registering-a-new-credential)
and [assertion verification](https://www.w3.org/TR/webauthn-3/#sctn-verifying-assertion).
Check the format-specific fields and original signed bytes. Add tests for malformed
statements, wrong algorithms and mismatched signatures. X.509 parsing uses Peculiar.
[Statement checks](src/attestation.ts) distinguish packed self-signatures, certificate
signatures, U2F registration bytes and Apple nonce/key binding. [Path checks](src/certificates.ts)
operate on an ordered chain, require valid signatures on available links and check dates,
CA, path length, key usage and critical extensions. The optional PEM anchor belongs only to
that Inspector view. This is a diagnostic subset of PKIX. No root supplied by a credential
can set a trusted verdict.

## Local metadata

The display-only catalog contains IDs and names from [Convenience MDS](https://c-mds.fidoalliance.org/).
Review the serial number and generated diff when updating. No network is used at build time.

```sh
curl -fsSL https://c-mds.fidoalliance.org/ -o /tmp/rskey-names.json
node catalog.mjs /tmp/rskey-names.json
npx biome format --write src/catalog.ts
```

[Signed MDS import](src/mds.ts) supports the RS256 profile with the three-certificate x5c
chain to the [GlobalSign R46 key](https://fidoalliance.org/metadata/). The pin is SHA-256 of
the DER SubjectPublicKeyInfo. Review the pin and CRL links on signer rotation. The app checks
both issuer CRLs, signature, update deadline and serial against the snapshot and current tab.
It cannot establish that a newer release is unavailable. Follow the [MDS terms](https://fidoalliance.org/metadata/metadata-legal-terms/).
Keep full metadata files outside this repository. For the optional tests, use the three links
in Explorer and set `MDS_DIR` to an absolute directory containing `mds.jwt`, `leaf.crl` (signer)
and `root.crl` (issuer). The display cache provides no security assertions.

The offline Related Origins check uses `tldts` with private suffixes for the registrable label.
The [Signal API](src/signals.ts) test replaces the three browser methods with spies. Never use
real accounts in this test.

## Extensions

Add the input control and limitations in [the editor](src/editor.ts), its binary
conversions in [request validation](src/request.ts), and output interpretation in
[the inspector](src/inspector.ts). Check both client and authenticator outputs.
Keep sensitive values out of the default report and persistent storage.
Include an ignored-input case. Test supported flows with a virtual authenticator in
[Playwright](tests/flow.spec.ts). A browser may discard a field before sending it to a key.

## Visual changes

The logo, theme bootstrap, Geist fonts and layout tokens come from the RS-Key landing page.
Keep both steps in [Playground](src/playground.ts) visible together. Each [editor](src/editor.ts)
owns its options and draft JSON. Navigation preserves both instances. Keep the [picker](src/picker.ts)
trigger separate from its list so that choosing an option closes the list exactly once.
After registration, select the new credential and focus the sign-in action.
Keep the header line inside the active route link so it follows font and width changes.
Only manual theme changes animate. Test narrow and wide layouts, both themes, keyboard
navigation and reduced motion.

## Touchscreen board

| File | Role |
| --- | --- |
| [stage.ts](src/stage.ts) | Places, flight, buttons, focus and the outline before the model loads |
| [scene.ts](src/scene.ts) | Model, materials, light and touch position. Loads after the page |
| [flat.ts](src/flat.ts) | Still pictures with a live screen, in place of the scene for reduced motion |
| [pictures.ts](src/pictures.ts) | Generated places of the screen and the buttons in those pictures |
| [pose.ts](src/pose.ts) | Resting and open poses, shared with the outline script |
| [device.ts](src/device.ts) | `Device` interface and the `?release=` and `?preview=` parameters |

The page draws only while the board is visible and moving. Between the pages, `leave`
and `arrive` in `stage.ts` move the canvas to the title and back. With reduced motion
`scene.ts` and the model never load. `flat.ts` has the same `Renderer` interface and shows
`static/assets/board`. A change of the setting replaces one with the other.

The board shows `static/assets/home.png` at rest. It switches to `static/assets/splash.png`
as it turns over and keeps it until the firmware draws its first lit frame.
The splash is that frame from the v0.5.2 display firmware, captured at 240 × 320 before scaling.
The download progress and version stay below the board.

The browser tests ask for reduced motion, because the model is slow without a graphics card.
One [board test](tests/board.spec.ts) loads the model. No test covers the flight, so after a change
of the poses or the layout look at the opening and closing board at each width.

The model comes from `design/display-board.blend` in the landing repository.
[The export script](design/export-board.py) lists the commands. The CSP of the page permits no WebAssembly,
so [the build](scripts.mjs) takes the JavaScript decoder of meshoptimizer. The model is part of
a script chunk, because the CSP permits no requests. After a change of the model or the poses, run:

```sh
node design/outline.mjs && npx biome format --write src/outline.ts
node design/pictures.mjs && npx biome format --write src/pictures.ts
```

### Emulator

| File | Role |
| --- | --- |
| [emulator.ts](src/emulator.ts) | One run of the emulator on the page side. Loads when the board opens |
| [emulator.worker.ts](src/emulator.worker.ts) | Runs the board, saves it, and downloads the firmware |
| [firmware.ts](src/firmware.ts) | Selects the image, checks its size and SHA-256, unpacks preview archives |
| [hooks.ts](src/hooks.ts) | Puts the key in place of `navigator.credentials` and takes it away again |
| [keystore.ts](src/keystore.ts) | Flash, fuses and firmware in IndexedDB |
| [screens.ts](src/screens.ts) | Screens while the firmware does not draw |
| `src/wasm` | Built emulator and boot ROM |

`ceremony` in [session.ts](src/session.ts) does not know about the hooks. It only waits for at
least two minutes, because the emulated key is slow. Verification is the same for all keys.

The CSP in `index.html` does not apply to the worker, because a worker takes its policy from
the headers of its own file. So the page keeps `connect-src 'none'` and needs no
`'wasm-unsafe-eval'`. If the host starts to send a CSP header, the worker needs
`'wasm-unsafe-eval'` and `connect-src 'self' https://flash.rskey.dev https://rskey.fob.wtf https://rskey-assets.cofob.dev`.

The [browser emulator](https://github.com/RS-Key/rsk-emu/tree/b3e06580609954e62b12a68e27dd333886ab46fd/web)
uses the firmware libraries pinned by `web/Cargo.lock`. To rebuild both files,
start in the demo checkout. Install Rust 1.99.1 with the `wasm32-unknown-unknown`
target, `wasm-bindgen-cli` 0.2.129 and Binaryen 133 (`wasm-opt`).

```sh
set -eu
demo=$PWD
src=$(mktemp -d)
git init "$src"
cd "$src"
git fetch --depth=1 https://github.com/RS-Key/rsk-emu.git b3e06580609954e62b12a68e27dd333886ab46fd
git checkout --detach b3e06580609954e62b12a68e27dd333886ab46fd
cargo test --locked --manifest-path web/Cargo.toml
node --test web/test/*.test.mjs
cargo emu web
cmp target/web/bootrom.bin "$demo/src/wasm/bootrom.bin"
cmp target/web/bootrom-LICENSE.txt "$demo/src/wasm/bootrom-LICENSE.txt"
cp target/web/rsk_emu.js target/web/rsk_emu_bg.wasm "$demo/src/wasm/"
cd "$demo"
npm run check
```

The boot ROM and its license are unchanged. Trace packets come from the host link, before
WebAuthn attestation filtering. Only the emulator worker can request them. Keep sensitive
command bytes out of the packet queue. The emulator handles PRF requests through CTAP PIN/UV
protocol 2. Blob I/O supports direct `largeBlob` and the RS-Key single-fragment encrypted array.
PRF results must only reach the current selection. The complete private export includes
trace data and firmware version. Never add either raw packets or PRF results to diagnostics.

Run `LIVE_FIRMWARE=1 CHROME_CHANNEL=chrome npm run check` to exercise the latest display
release. For the separate composite test also set `COMPOSITE_UF2` to an absolute path to a
display build with `display,composite-pqc,pqc-self-attestation,advertise-pqc`. The test serves
the image to the emulator via a mocked flasher response. Keep UF2 files outside this repo.

`rsk_emu.d.ts` is written by hand. It must match `web/src/lib.rs` in `rsk-emu`. `Board` has no input for the BOOT button yet.
