// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { actions, button, dialog, el, external, note } from './ui.ts'

const mdn = 'https://developer.mozilla.org/en-US/docs/Web/API/'
const data = mdn + 'Web_Authentication_API/Authenticator_data'
const extensions = mdn + 'Web_Authentication_API/WebAuthn_extensions'
const creation = mdn + 'PublicKeyCredentialCreationOptions'
const client = mdn + 'AuthenticatorResponse/clientDataJSON'
const spec = 'https://www.w3.org/TR/webauthn-3/#'
const mds = 'https://fidoalliance.org/specs/mds/fido-metadata-service-v3.1-ps-20250521.html'
const ctap =
  'https://fidoalliance.org/specs/fido-v2.3-ps-20260226/fido-client-to-authenticator-protocol-v2.3-ps-20260226.html'

const topics = {
  register: [
    'Create a passkey',
    'The authenticator creates a key pair for this site. The playground saves the public key in this browser so it can check future sign-ins.',
    'https://web.dev/articles/passkey-registration',
    'sctn-registering-a-new-credential',
  ],
  signIn: [
    'Sign in with a passkey',
    'The authenticator signs data tied to a fresh challenge. The playground checks the signature with a public key saved during registration.',
    'https://web.dev/articles/passkey-form-autofill',
    'sctn-verifying-assertion',
  ],
  challenge: [
    'Challenge',
    'A random value used once to tie a response to its request. A server normally generates it. Here the playground generates it locally and records a hash to prevent reuse.',
    client,
    'sctn-cryptographic-challenges',
  ],
  rp: [
    'Relying party ID',
    'The domain a credential belongs to, without the scheme or port. This demo limits it to the current hostname. The authenticator returns its SHA-256 hash.',
    creation,
    'rp-id',
  ],
  origin: [
    'Origin',
    'The browser records the scheme, host and port of the calling page. The verifier checks the origin to make sure the request came from the expected site.',
    client,
    'dictionary-client-data',
  ],
  up: [
    'User presence (UP)',
    'This flag reports a gesture such as touching a security key. A touch alone does not identify the person.',
    data,
    'sctn-authenticator-data',
  ],
  uv: [
    'User verification (UV)',
    'The authenticator can check the user with a PIN or biometrics. Required means the check must succeed. Preferred allows a response without verification.',
    data,
    'user-verification',
  ],
  discoverable: [
    'Discoverable credential',
    'The authenticator can find this passkey for a site even when the site supplies no credential ID. This allows choosing an account during sign-in.',
    creation,
    'discoverable-credential',
  ],
  attachment: [
    'Authenticator type',
    'A platform authenticator is built into this device. A cross-platform authenticator can be a roaming security key or another device such as a phone.',
    creation,
    'sctn-authenticator-attachment-modality',
  ],
  backup: [
    'Backup flags',
    'BE says whether a credential is eligible for backup. BS says whether the authenticator reports it as currently backed up.',
    data,
    'sctn-authenticator-data',
  ],
  counter: [
    'Signature counter',
    'Some authenticators increment a counter when signing. A change can help detect unusual use. Some always return zero, and a warning alone does not prove a key was copied.',
    data,
    'sctn-sign-counter',
  ],
  algorithm: [
    'Signature algorithm',
    'The site offers algorithms in preference order. The credential public key identifies the one to use when checking a signature. COSE assigns each algorithm a numeric ID.',
    creation,
    'credential-public-key',
  ],
  credential: [
    'Credential ID',
    'An opaque identifier for one passkey. At sign-in it lets the site look up the saved public key. Treat IDs as private when sharing diagnostics.',
    mdn + 'Web_Authentication_API',
    'credential-id',
  ],
  attestation: [
    'Attestation',
    'At registration, an authenticator may provide evidence about how a key was created. A valid signature alone does not establish trust in a manufacturer. The browser may omit identifying evidence.',
    mdn + 'AuthenticatorAttestationResponse/attestationObject',
    'sctn-attestation',
  ],
  aaguid: [
    'AAGUID',
    'A model identifier for a type of authenticator or passkey provider. An all-zero value can hide the model. A matching name alone cannot authenticate a device.',
    'https://web.dev/articles/webauthn-aaguid',
    'aaguid',
  ],
  cose: [
    'COSE public key',
    'COSE stores the key as a compact map. Label 1 identifies the key type and label 3 the signature algorithm. The remaining fields depend on that type.',
    'https://www.rfc-editor.org/rfc/rfc9052.html#section-7',
    'credential-public-key',
  ],
  encoding: [
    'Byte formats',
    'Hex uses two digits per byte. Base64URL makes bytes safe to put into text. CBOR is a compact binary format. Its diagnostic view shows the decoded structure, while Hex and Base64URL preserve the exact bytes.',
    'https://www.rfc-editor.org/rfc/rfc8949.html#section-8',
  ],
  related: [
    'Related origins',
    'Several sites can share a relying party ID if the browser supports it and the relying party explicitly lists the other origins. The tool below checks a pasted list locally.',
    'https://web.dev/articles/webauthn-related-origin-requests',
  ],
  signals: [
    'WebAuthn signals',
    'A site can tell a passkey provider when a credential becomes unknown, which credentials it still accepts, or that an account name changed. Sending a signal can affect synced passkeys.',
    mdn + 'PublicKeyCredential/signalUnknownCredential_static',
  ],
  client: [
    'Client data',
    'The browser puts the operation type, challenge and origin into clientDataJSON. The verifier hashes the exact bytes, including whitespace.',
    client,
    'dictionary-client-data',
  ],
  auth: [
    'Authenticator data',
    'The key returns the RP ID hash, flags and counter. Registration can include a public key. Both operations can include extension data.',
    data,
    'sctn-authenticator-data',
  ],
  extensions: [
    'WebAuthn extensions',
    'Optional features requested by the site. Browser outputs and data from the authenticator can differ. A missing result is inconclusive.',
    extensions,
    'sctn-extensions',
  ],
  prf: [
    'Pseudorandom function (PRF)',
    'A passkey can derive a secret from an input. An application can use it to protect local data. Never share the output. This playground hides it from exports.',
    extensions + '#prf',
    'prf-extension',
  ],
  largeBlob: [
    'Large blob',
    'Ask for storage support at registration. During sign-in you can read or replace data attached to a single passkey.',
    extensions + '#largeblob',
    'sctn-large-blob-extension',
  ],
  credBlob: [
    'Credential blob',
    'A small value stored with the credential at registration. Request it again at sign-in. Support and size limits depend on the authenticator.',
    ctap + '#:~:text=Credential%20Blob%20(credBlob)',
    'sctn-extensions',
  ],
  ctap: [
    'Client to Authenticator Protocol',
    'CTAP carries commands and replies between a client and a security key. Here you can see that exchange only for the emulator. Sensitive messages show timing and status only.',
    ctap,
  ],
  mds: [
    'FIDO Metadata Service',
    'The signed metadata file (BLOB) describes authenticator models and status reports. Two certificate revocation lists (CRLs) help check that the signing certificates are still valid. The built-in name search works without these files.',
    mds,
  ],
} as const

export type Topic = keyof typeof topics
export function help(topic: Topic, result?: string) {
  const [name, description, url, section] = topics[topic]
  const source = url.startsWith(mdn)
    ? 'MDN'
    : url.startsWith('https://web.dev/')
      ? 'web.dev'
      : url.startsWith('https://www.rfc-editor.org/')
        ? 'RFC Editor'
        : 'FIDO Alliance'
  const trigger = button(
    '',
    () => {
      dialog(
        name,
        el('p', '', description),
        result && note(result),
        actions(external(source, url), section && external('W3C specification', spec + section)),
      )
    },
    'hint',
    'info',
  )
  trigger.setAttribute('aria-label', 'About ' + name)
  trigger.setAttribute('aria-haspopup', 'dialog')
  return trigger
}

let sequence = 0
export function explained(
  label: string,
  input: HTMLInputElement | HTMLTextAreaElement,
  topic: Topic,
  tip?: string,
) {
  const caption = el('label', '', label)
  input.id = 'field-' + ++sequence
  caption.htmlFor = input.id
  return el('div', 'field', el('span', '', caption, help(topic)), input, tip && el('small', '', tip))
}
