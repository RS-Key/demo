// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { ml_dsa44, ml_dsa65, ml_dsa87 } from '@noble/post-quantum/ml-dsa.js'
import { ed25519 } from '@noble/curves/ed25519.js'
import { p256, p384 } from '@noble/curves/nist.js'
import { b64, bytes, join, random, text, utf } from '../src/bytes.ts'
import { verifySignature, importKey } from '../src/algorithms.ts'
import { suites } from '../src/composite.ts'
import { related } from '../src/origins.ts'
import { fragment, restore, playwright } from '../src/scenario.ts'
import { creation, request } from '../src/request.ts'
import { verifyMDS } from '../src/mds.ts'
import { inputs, outputs } from '../src/emulated-extensions.ts'
import { catalog } from '../src/catalog.ts'

for (const suite of suites)
  test('Composite ' + suite.id + ' rejects either changed half', async () => {
    const pq = { 44: ml_dsa44, 65: ml_dsa65, 87: ml_dsa87 }[suite.level]
    const ec = suite.curve === 'ES256' ? p256 : p384
    const ed = suite.id === -58
    const pair = pq.keygen()
    const secret = (ed ? ed25519 : ec).utils.randomSecretKey()
    try {
      const pub = ed ? ed25519.getPublicKey(secret) : ec.getPublicKey(secret, false)
      const key = new Map<number, number | Uint8Array<ArrayBuffer>>([
        [1, 7],
        [3, suite.id],
        [-1, join(pair.publicKey, pub)],
      ])
      const data = utf('interoperability')
      const rep = join(
        utf('CompositeAlgorithmSignatures2025'),
        suite.context,
        new Uint8Array(1),
        new Uint8Array(await crypto.subtle.digest(suite.hash, data)),
      )
      const first = pq.sign(rep, pair.secretKey, { context: suite.context })
      const second = ed ? ed25519.sign(rep, secret) : ec.sign(rep, secret, { format: 'der' })
      const good = join(first, second)
      assert.equal(await verifySignature(key, suite.id, good, data), true)
      for (const at of [0, good.length - 1]) {
        const bad = good.slice()
        bad[at] ^= 1
        assert.equal(await verifySignature(key, suite.id, bad, data), false)
      }
      await assert.rejects(verifySignature(key, suite.id, first, data), /Truncated composite/)
      key.set(-1, join(pair.publicKey, new Uint8Array(pub.length)))
      await assert.rejects(importKey(key), /Invalid/)
    } finally {
      pair.secretKey.fill(0)
      secret.fill(0)
    }
  })

test('links and scripts only contain validated public policy, even for custom requests', () => {
  const host = 'localhost'
  const secret = random()
  const options = {
    ...creation(host, secret),
    pubKeyCredParams: [{ type: 'public-key', alg: -54, extra: secret }],
    extensions: { credBlob: secret, prf: { eval: { first: secret } } },
    attestationFormats: [secret, 'packed'],
  }
  const req = request('create', options, host)
  const hash = fragment(req)
  const body = text(bytes(hash.split('.')[1]))
  for (const value of [secret, options.user.id, options.challenge]) {
    assert.ok(!body.includes(value))
    assert.ok(!playwright(req).includes(value))
  }
  const a = restore(hash, host)
  const b = restore(hash, 'example.com')
  assert.equal(b.rp, 'example.com')
  assert.notEqual(a.challenge, b.challenge)
  assert.notEqual(a.user?.id, b.user?.id)
  assert.deepEqual(a.offered, [-54])
  const extra = JSON.parse(body)
  extra.policy.user = options.user
  assert.throws(() => restore('settings-v1.' + b64(utf(JSON.stringify(extra))), host), /private/)
  assert.throws(() => restore('settings-v1.' + 'a'.repeat(5000), host), /Base64URL/)
  const get = request(
    'get',
    {
      challenge: random(),
      allowCredentials: [{ type: 'public-key', id: secret }],
      extensions: { largeBlob: { write: secret } },
    },
    host,
  )
  assert.notEqual(restore(fragment(get), host).ids[0], secret)
  assert.ok(!text(bytes(fragment(get).split('.')[1])).includes(secret))
})

test('related origins use PSL labels, exact ports and a five-label budget', async () => {
  const origins = [
    'not a URL',
    'https://a.org',
    'https://b.org',
    'https://c.org',
    'https://d.org',
    'https://e.org',
    'https://f.org',
    'https://www.a.co.uk:4040',
    'https://entry.a.github.io',
  ]
  const run = (caller: string) => related(caller, JSON.stringify({ origins }))
  assert.equal((await run('https://f.org')).match, false)
  assert.equal((await run('https://www.a.co.uk:4040')).match, true)
  assert.equal((await run('https://www.a.co.uk')).match, false)
  assert.equal((await run('https://entry.a.github.io')).match, true)
  await assert.rejects(related('https://a.org', '{"origins":[false]}'), /array of strings/)
})

test('compressed blobs are bounded by declared size', async () => {
  const data = { largeBlob: { write: utf('example') } }
  const { large } = await inputs(data)
  assert.ok(large?.compressed)
  const read = { largeBlob: { read: true } }
  const args = { blob: large.compressed, originalSize: large.size }
  const auth = new Uint8Array(37)
  assert.deepEqual(await outputs(read, auth, args, false), { largeBlob: { blob: utf('example').buffer } })
  await assert.rejects(outputs(read, auth, { ...args, originalSize: 1 }, false), /declared size/)
  await assert.rejects(outputs(read, auth, { ...args, originalSize: 8 }, false), /Incomplete/)
  await assert.rejects(
    outputs(read, auth, { ...args, originalSize: 65537 }, false),
    /Invalid large blob size/,
  )
})
test('bundled display catalog has model names and rejects unsigned metadata', async () => {
  assert.match(catalog.get('eabb46cc-e241-80bf-ae9e-96fa6d2975cf') ?? '', /TOKEN2/)
  await assert.rejects(
    verifyMDS(b64(utf('{"alg":"none"}')) + '.e30.AA', [utf(''), utf('')]),
    /signing profile/,
  )
})
const mds = process.env.MDS_DIR
test('current signed MDS and CRLs, signature mismatch, invalid CRL and expiry', {
  skip: !mds,
}, async () => {
  const jwt = (await readFile(mds + '/mds.jwt', 'utf8')).trim()
  const crls = await Promise.all(
    ['leaf', 'root'].map(async (name) => new Uint8Array(await readFile(mds + '/' + name + '.crl'))),
  )
  const verified = await verifyMDS(jwt, crls)
  assert.ok(verified.models.size > 300)
  const [h, p, s] = jwt.split('.')
  await assert.rejects(
    verifyMDS(h + '.' + p + '.' + (s[0] === 'A' ? 'B' : 'A') + s.slice(1), crls),
    /Invalid MDS signature/,
  )
  await assert.rejects(
    verifyMDS(jwt, crls, new Date(verified.expires + 1000)),
    /expired|update due|validity period/,
  )
  const bad = crls[0].slice()
  bad[bad.length - 1] ^= 1
  await assert.rejects(verifyMDS(jwt, [bad, crls[1]]), /Invalid CRL signature/)
})
