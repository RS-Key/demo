// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import { utf } from '../src/bytes.ts'
import { hook, type Request, type Result, rpIdFor } from '../src/hooks.ts'

class Container {
  async create() {
    return 'browser'
  }
  async get() {
    return 'browser'
  }
}
const Credential = Object.assign(class {}, { isConditionalMediationAvailable: async () => true })
const define = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
let native: CredentialsContainer
beforeEach(() => {
  native = new Container() as unknown as CredentialsContainer
  define('navigator', { credentials: native })
  define('location', { hostname: 'localhost', origin: 'http://localhost:4821' })
  define('PublicKeyCredential', Credential)
})
const publicKey = { challenge: utf('challenge'), rpId: 'localhost' }
const account = (name: string) => ({
  id: utf(name),
  authData: utf('data'),
  signature: utf('signature'),
  userName: name,
})
const never = () => new Promise<never>(() => {})

test('closing the emulator gives the calls back to the browser', async () => {
  const unhook = hook({ call: async () => ({ assertions: [account('a')] }), cancel() {} }, never)
  assert.ok((await native.get({ publicKey })) instanceof PublicKeyCredential)
  assert.equal(await PublicKeyCredential.isConditionalMediationAvailable(), false)
  assert.equal(await native.get({ password: true } as CredentialRequestOptions), 'browser')
  unhook()
  assert.equal(await native.get({ publicKey }), 'browser')
  assert.equal(await PublicKeyCredential.isConditionalMediationAvailable(), true)
  assert.deepEqual(Object.getOwnPropertyNames(native), [])
  assert.equal('isUserVerifyingPlatformAuthenticatorAvailable' in PublicKeyCredential, false)
})

test('a browser without WebAuthn is as before after closing', () => {
  Reflect.deleteProperty(globalThis, 'PublicKeyCredential')
  const unhook = hook({ call: never, cancel() {} }, never)
  assert.ok(globalThis.PublicKeyCredential)
  unhook()
  assert.equal('PublicKeyCredential' in globalThis, false)
})

test('a stopped request is cancelled on the key', async (t) => {
  const cancelled: number[] = []
  const stop = new AbortController()
  const unhook = hook(
    {
      call() {
        queueMicrotask(() => stop.abort(new DOMException('Stopped', 'AbortError')))
        return never()
      },
      cancel: (id) => cancelled.push(id),
    },
    never,
  )
  t.after(unhook)
  const request = native.get({ publicKey, signal: stop.signal })
  await assert.rejects(request, { name: 'AbortError' })
  assert.deepEqual(cancelled, [1])
})

test('the visitor selects one of several accounts', async () => {
  let pick: number | null = 1
  const names: string[][] = []
  const unhook = hook(
    {
      call: async () => ({ assertions: [account('ann'), { ...account('bob'), userName: '' }] }),
      cancel() {},
    },
    async (list) => {
      names.push(list)
      return pick
    },
  )
  const chosen = (await native.get({ publicKey })) as PublicKeyCredential
  assert.deepEqual(new Uint8Array(chosen.rawId), utf('bob'))
  assert.deepEqual(names, [['ann', 'Ym9i…']])
  pick = null
  await assert.rejects(native.get({ publicKey }), { name: 'NotAllowedError' })
  unhook()
})

test('a refusal of the key becomes a browser error', async () => {
  let result: Result = {}
  const calls: Request[] = []
  const unhook = hook(
    {
      call: async (call) => {
        calls.push(call)
        return result
      },
      cancel() {},
    },
    never,
  )
  const create = () =>
    native.create({
      publicKey: {
        challenge: utf('challenge'),
        rp: { name: 'Test' },
        user: { id: utf('user'), name: 'ann', displayName: 'Ann' },
        pubKeyCredParams: [{ type: 'public-key', alg: -8 }],
        authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
      },
    })
  for (const [answer, name, message] of [
    [{ status: 0x19 }, 'InvalidStateError', /already has/],
    [{ status: 0x99 }, 'NotAllowedError', /0x99/],
    [{ noVerification: true }, 'NotAllowedError', /FIDO PIN/],
    [{ lost: 'the emulator was closed' }, 'NotAllowedError', /was closed/],
  ] as const) {
    result = answer
    await assert.rejects(create(), { name, message })
  }
  assert.equal(calls[0].rpId, 'localhost')
  assert.equal(calls[0].verification, 'Required')
  assert.deepEqual(calls[0].create?.algorithms, [-8])
  assert.equal(calls[0].create?.discoverable, true)
  unhook()
})

test('a page cannot use the RP ID of another site', () => {
  assert.equal(rpIdFor(undefined, 'demo.rskey.dev'), 'demo.rskey.dev')
  assert.equal(rpIdFor('rskey.dev', 'demo.rskey.dev'), 'rskey.dev')
  for (const [id, host] of [
    ['dev', 'demo.rskey.dev'],
    ['key.dev', 'demo.rskey.dev'],
    ['example.com', 'demo.rskey.dev'],
    [undefined, '127.0.0.1'],
  ])
    assert.throws(() => rpIdFor(id, host as string), { name: 'SecurityError' })
})
