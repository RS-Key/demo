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

## Attestation

Follow [WebAuthn registration](https://www.w3.org/TR/webauthn-3/#sctn-registering-a-new-credential)
and [assertion verification](https://www.w3.org/TR/webauthn-3/#sctn-verifying-assertion).
Check the format-specific fields and original signed bytes. Add tests for malformed
statements, wrong algorithms and mismatched signatures. X.509 parsing uses Peculiar.
The packed verifier checks a self-signature or a supported certificate public key.
Certificate profiles, chain validation and trust anchors are separate concerns.
Do not infer trust from a signature check.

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
Test narrow and wide layouts, both themes, keyboard navigation and reduced motion.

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
`'wasm-unsafe-eval'` and `connect-src 'self' https://rskey.fob.wtf https://rskey-assets.cofob.dev`.

To update the emulator, build it in the RS-Key repository and copy four files:

```sh
nix develop .#web -c ./scripts/build-web.sh
cp target/web/{rsk_emu.js,rsk_emu_bg.wasm,bootrom.bin,bootrom-LICENSE.txt} ../rs-key-demo/src/wasm/
```

`rsk_emu.d.ts` is written by hand. It must match `tools/emu/web/src/lib.rs`. Then run the test
with `LIVE_FIRMWARE=1`. `Board` has no input for the BOOT button yet.
