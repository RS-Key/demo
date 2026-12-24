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
