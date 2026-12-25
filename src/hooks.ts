// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { inputs, outputs, type InputsForKey, type Outputs } from './emulated-extensions.ts'
import { traces, type Trace } from './trace.ts'
import { type Bytes, b64, check, utf } from './bytes.ts'

/** One CTAP request, as the worker takes it. */
export interface Request {
  id: number
  hash: Bytes
  rpId: string
  credentials: Bytes[]
  verification: 'Required' | 'Preferred' | 'Discouraged'
  ext?: InputsForKey
  attested: boolean
  create?: {
    rpName: string
    user: { id: Bytes; name: string; displayName: string }
    algorithms: number[]
    discoverable: boolean
  }
}
export interface Assertion {
  id: Bytes
  ext?: Outputs
  authData: Bytes
  signature: Bytes
  user?: Bytes
  userName: string
}
export interface Created {
  id: Bytes
  ext?: Outputs
  authData: Bytes
  algorithm: number
  publicKey?: Bytes
  attestationObject: Bytes
}
export interface Result {
  created?: Created
  assertions?: Assertion[]
  status?: number
  noVerification?: boolean
  tooLarge?: boolean
  lost?: string
}
export interface Key {
  call(call: Request, trace?: Trace): Promise<Result>
  cancel(id: number): void
}

const NO_PIN = 'The key has no FIDO PIN. Set one on its display: Settings, Security, Set FIDO PIN.'
const refusals = new Map<number, [string, string]>([
  [0x19, ['InvalidStateError', 'This key already has a passkey for the account.']],
  [0x26, ['NotSupportedError', 'The key supports none of the requested algorithms.']],
  [0x27, ['NotAllowedError', 'The request was denied on the key.']],
  [0x28, ['NotAllowedError', 'The key has no room for another passkey.']],
  [0x2d, ['NotAllowedError', 'The request was cancelled.']],
  [0x2e, ['NotAllowedError', 'The key has no passkey for this site.']],
  [0x2f, ['NotAllowedError', 'Nobody approved the request on the key in time.']],
  [0x31, ['NotAllowedError', 'The PIN was wrong.']],
  [0x32, ['NotAllowedError', 'The PIN is blocked. Only a reset of the key removes the block.']],
  [0x34, ['NotAllowedError', 'Too many wrong PINs. Press RESET and try again.']],
  [0x35, ['NotAllowedError', NO_PIN]],
  [0x36, ['NotAllowedError', 'The key needs its PIN for this request.']],
  [0x3c, ['NotAllowedError', 'Too many wrong PINs. Press RESET and try again.']],
  [0x3f, ['NotAllowedError', 'The PIN was wrong.']],
])
function refusal({ noVerification, tooLarge, status, lost }: Result) {
  if (noVerification) return new DOMException(NO_PIN, 'NotAllowedError')
  if (tooLarge) return new DOMException('The request is too long for the key.', 'NotAllowedError')
  if (status === undefined)
    return new DOMException(`The key did not finish: ${lost || 'no reason'}.`, 'NotAllowedError')
  const [name, why] = refusals.get(status) ?? ['NotAllowedError', 'The key refused the request.']
  return new DOMException(`${why} (CTAP 0x${status.toString(16).padStart(2, '0')})`, name)
}

function buffer(source: BufferSource): Bytes {
  if (source instanceof ArrayBuffer) return new Uint8Array(source.slice(0))
  return new Uint8Array(source.buffer, source.byteOffset, source.byteLength).slice()
}
/** The rule of WebAuthn, without the list of public suffixes. A parent domain needs two labels. */
export function rpIdFor(asked: string | undefined, host: string) {
  const id = asked ?? host
  if (/^[\d.]+$|:/.test(host) || (id !== host && !(id.includes('.') && host.endsWith('.' + id))))
    throw new DOMException(`The RP ID ${id} does not belong to this page.`, 'SecurityError')
  return id
}
async function clientData(type: string, challenge: BufferSource) {
  const data = utf(
    JSON.stringify({
      type,
      challenge: b64(buffer(challenge)),
      origin: location.origin,
      crossOrigin: false,
    }),
  )
  return { data, hash: new Uint8Array(await crypto.subtle.digest('SHA-256', data)) }
}
const listed = (list: PublicKeyCredentialDescriptor[] = []) =>
  list.filter((d) => d.type === 'public-key').map((d) => buffer(d.id))
const verification = (asked?: string) =>
  asked === 'required' ? 'Required' : asked === 'discouraged' ? 'Discouraged' : 'Preferred'

/** An object that passes instanceof and has the answer in its own properties. */
function shaped(type: string, fields: object) {
  const base = (globalThis as unknown as Record<string, { prototype: object } | undefined>)[type]
  const own = Object.entries(fields).map(([name, value]) => [name, { value, enumerable: true }])
  return Object.create(base?.prototype ?? null, Object.fromEntries(own))
}
function credential(id: Bytes, response: object, json: object, extensions: object) {
  const common = { id: b64(id), type: 'public-key', authenticatorAttachment: 'cross-platform' }
  return shaped('PublicKeyCredential', {
    ...common,
    rawId: id.buffer,
    response,
    getClientExtensionResults: () => extensions,
    toJSON: () => ({ ...common, rawId: common.id, response: json, clientExtensionResults: extensions }),
  }) as PublicKeyCredential
}
function registered(client: Bytes, c: Created, extensions: object) {
  const transports = ['usb']
  const response = shaped('AuthenticatorAttestationResponse', {
    clientDataJSON: client.buffer,
    attestationObject: c.attestationObject.buffer,
    getAuthenticatorData: () => c.authData.slice().buffer,
    getPublicKey: () => c.publicKey?.slice().buffer ?? null,
    getPublicKeyAlgorithm: () => c.algorithm,
    getTransports: () => transports,
  })
  const json = {
    clientDataJSON: b64(client),
    attestationObject: b64(c.attestationObject),
    authenticatorData: b64(c.authData),
    publicKey: c.publicKey && b64(c.publicKey),
    publicKeyAlgorithm: c.algorithm,
    transports,
  }
  return credential(c.id, response, json, extensions)
}
function signed(client: Bytes, a: Assertion, ext: object) {
  const response = shaped('AuthenticatorAssertionResponse', {
    clientDataJSON: client.buffer,
    authenticatorData: a.authData.buffer,
    signature: a.signature.buffer,
    userHandle: a.user?.buffer ?? null,
  })
  const json = {
    clientDataJSON: b64(client),
    authenticatorData: b64(a.authData),
    signature: b64(a.signature),
    userHandle: a.user && b64(a.user),
  }
  return credential(a.id, response, json, ext)
}

/** Saves the own properties of an object. The result puts them back. */
function remember(target: object, names: string[]) {
  const before = names.map((name) => [name, Object.getOwnPropertyDescriptor(target, name)] as const)
  return () => {
    for (const [name, was] of before)
      if (was) Object.defineProperty(target, name, was)
      else Reflect.deleteProperty(target, name)
  }
}
/**
 * Sends the WebAuthn calls of this page to the key. The result gives them back to the browser.
 * The caller sets the time limit with its signal. The worker sends CTAP events only to this request's observer.
 */
export function hook(
  key: Key,
  choose: (accounts: string[], signal?: AbortSignal) => Promise<number | null>,
) {
  const native = navigator.credentials
  const browser = { create: native.create.bind(native), get: native.get.bind(native) }
  let last = 0
  async function run(call: Omit<Request, 'id'>, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const id = ++last
    let stop = () => {}
    const stopped = new Promise<never>((_, reject) => {
      stop = () => {
        key.cancel(id)
        reject(signal?.reason)
      }
      signal?.addEventListener('abort', stop, { once: true })
    })
    try {
      return await Promise.race([key.call({ id, ...call }, signal && traces.get(signal)), stopped])
    } finally {
      signal?.removeEventListener('abort', stop)
    }
  }
  async function create(options: CredentialCreationOptions = {}) {
    const o = options.publicKey
    if (!o) return browser.create(options)
    const user = {
      id: buffer(o.user.id),
      name: String(o.user.name),
      displayName: String(o.user.displayName),
    }
    check(user.id.length >= 1 && user.id.length <= 64, 'The user ID must have 1 to 64 bytes.')
    const asked = o.authenticatorSelection ?? {}
    if (asked.authenticatorAttachment === 'platform')
      throw new DOMException('The emulated key is not a platform authenticator.', 'NotAllowedError')
    const wish = asked.residentKey ?? (asked.requireResidentKey ? 'required' : 'discouraged')
    const discoverable = wish !== 'discouraged'
    const client = await clientData('webauthn.create', o.challenge)
    const call = {
      hash: client.hash,
      ext: await inputs(o.extensions),
      rpId: rpIdFor(o.rp.id, location.hostname),
      credentials: listed(o.excludeCredentials),
      verification: verification(asked.userVerification),
      attested: (o.attestation ?? 'none') !== 'none',
      create: {
        rpName: String(o.rp.name),
        user,
        algorithms: o.pubKeyCredParams.length ? o.pubKeyCredParams.map((p) => p.alg) : [-7, -257],
        discoverable,
      },
    } as const
    const result = await run(call, options.signal ?? undefined)
    if (!result.created) throw refusal(result)
    return registered(client.data, result.created, {
      ...(o.extensions?.credProps ? { credProps: { rk: discoverable } } : {}),
      ...(await outputs(o.extensions, result.created.authData, result.created.ext, true)),
    })
  }
  async function get(options: CredentialRequestOptions = {}) {
    const o = options.publicKey
    if (!o) return browser.get(options)
    if (options.mediation === 'silent') return null
    if (options.mediation === 'conditional')
      throw new DOMException('The emulated key has no autofill.', 'NotSupportedError')
    const client = await clientData('webauthn.get', o.challenge)
    const signal = options.signal ?? undefined
    const call = {
      hash: client.hash,
      ext: await inputs(o.extensions),
      rpId: rpIdFor(o.rpId, location.hostname),
      credentials: listed(o.allowCredentials),
      verification: verification(o.userVerification),
      attested: false,
    } as const
    const result = await run(call, signal)
    const { assertions } = result
    if (!assertions?.length) throw refusal(result)
    const pick =
      assertions.length > 1
        ? await choose(
            // Without a PIN the key gives no names. The list of saved passkeys starts the ID in the same way.
            assertions.map((a) => a.userName || b64(a.id).slice(0, 12) + '…'),
            signal,
          )
        : 0
    signal?.throwIfAborted()
    if (pick === null) throw new DOMException('No account was chosen.', 'NotAllowedError')
    const selected = assertions[pick]
    return signed(
      client.data,
      selected,
      await outputs(o.extensions, selected.authData, selected.ext, false),
    )
  }

  const restore = [remember(native, ['create', 'get']), remember(globalThis, ['PublicKeyCredential'])]
  globalThis.PublicKeyCredential ??= class {} as typeof PublicKeyCredential
  const names = ['isUserVerifyingPlatformAuthenticatorAvailable', 'isConditionalMediationAvailable']
  restore.push(remember(PublicKeyCredential, names))
  const own = (value: unknown) => ({ value, configurable: true })
  Object.defineProperties(native, { create: own(create), get: own(get) })
  Object.defineProperties(
    PublicKeyCredential,
    Object.fromEntries(names.map((name) => [name, own(async () => false)])),
  )
  return () => {
    for (const back of restore.reverse()) back()
  }
}
