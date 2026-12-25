// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { type Bytes, b64, bytes, json, join, random, sha256, utf } from '../src/bytes.ts'
import { type Fields, decodeMap, parseAuth, readCBOR, diagnostic } from '../src/protocol.ts'
import { algorithm, ecdsaBytes, verifySignature, Unsupported } from '../src/algorithms.ts'
import { creation, request } from '../src/request.ts'
import { type ResponseData, verify } from '../src/verify.ts'
import { archive, validateArchive } from '../src/storage.ts'
import { diagnosticReport, explain } from '../src/session.ts'

const raw = (...x: number[]) => new Uint8Array(x)
function cbor(x: unknown): Bytes {
  function header(t: number, n: number) {
    const b = t << 5
    return n < 24 ? raw(b + n) : n < 256 ? raw(b + 24, n) : raw(b + 25, n >> 8, n)
  }
  if (typeof x === 'string') return join(header(3, utf(x).length), utf(x))
  if (typeof x === 'number') return x >= 0 ? header(0, x) : header(1, -1 - x)
  if (x instanceof Uint8Array) return join(header(2, x.length), new Uint8Array(x))
  if (Array.isArray(x)) return join(header(4, x.length), ...x.map(cbor))
  if (x instanceof Map) return join(header(5, x.size), ...[...x].flat().map(cbor))
  throw Error('Unsupported test item')
}
function der(r: Bytes) {
  const integer = (n: Bytes) => {
    let i = 0
    while (i < n.length - 1 && !n[i]) i++
    const x = n[i] >= 128 ? join(raw(0), n.slice(i)) : n.slice(i)
    return join(raw(2, x.length), x)
  }
  const ints = join(integer(r.slice(0, r.length / 2)), integer(r.slice(r.length / 2)))
  return join(raw(0x30, ints.length), ints)
}
const rp = 'demo.rskey.dev',
  origin = 'https://' + rp
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
  'verify',
  'sign',
])
const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey)
const key: Fields = new Map<number, number | Bytes>([
  [1, 2],
  [3, -7],
  [-1, 1],
  [-2, bytes(jwk.x)],
  [-3, bytes(jwk.y)],
])
const id = raw(1, 2, 3, 4),
  uid = bytes(random())
const base = {
  type: 'public-key',
  rawId: id,
  id: b64(id),
  attachment: 'platform',
  transports: ['internal'],
  extensions: { credProps: { rk: true } },
}
const rpHash = await sha256(utf(rp))
async function sign(data: Bytes, client: Bytes) {
  return der(
    new Uint8Array(
      await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        pair.privateKey,
        join(data, await sha256(client)),
      ),
    ),
  )
}
const create = request('create', creation(rp, 'private-test-name'), rp)
const make = async (fmt: string, invalid = false) => {
  const clientDataJSON = utf(
    JSON.stringify({ type: 'webauthn.create', challenge: create.challenge, origin }),
  )
  const data = join(rpHash, raw(69, 0, 0, 0, 0), new Uint8Array(16), raw(0, id.length), id, cbor(key))
  const sig = await sign(data, clientDataJSON)
  if (invalid) sig[sig.length - 1] ^= 1
  const statement: Fields =
    fmt === 'packed'
      ? new Map<string, number | Bytes>([
          ['alg', -7],
          ['sig', sig],
        ])
      : new Map()
  const attestationObject = cbor(
    new Map<string, unknown>([
      ['fmt', fmt],
      ['authData', data],
      ['attStmt', statement],
    ]),
  )
  return verify(create, { ...base, attestationObject, clientDataJSON }, origin, [])
}
const registered = await make('none')
assert.ok(registered.record)
const record = { ...registered.record, userId: b64(uid) }
const get = request('get', { challenge: random(), userVerification: 'required' }, rp)
async function assertion(
  flags = 5,
  clientOverrides: Record<string, unknown> = {},
  hash = rpHash,
  counter = 2,
): Promise<ResponseData> {
  const clientDataJSON = utf(
    JSON.stringify({ type: 'webauthn.get', challenge: get.challenge, origin, ...clientOverrides }),
  )
  const authenticatorData = join(hash, raw(flags, 0, 0, 0, counter))
  const signature = await sign(authenticatorData, clientDataJSON)
  return { ...base, clientDataJSON, authenticatorData, signature, userHandle: uid }
}
test('none registration saves only a public record and no trust claim', () => {
  assert.equal(registered.result, 'Registered')
  assert.equal(registered.checks.find((c) => c.name === 'Attestation trust')?.status, 'Not evaluated')
  assert.equal(registered.checks.find((c) => c.name === 'Attestation signature')?.status, 'Not applicable')
  assert.equal(registered.record?.userId, create.user?.id)
})
test('packed self-attestation verifies its signature and rejects a changed signature', async () => {
  assert.equal((await make('packed')).result, 'Registered')
  assert.equal((await make('packed', true)).result, 'Rejected')
  assert.equal((await make('android-key')).result, 'Unsupported')
})
test('ES256 assertion verifies the original bytes and updates the counter', async () => {
  const v = await verify(get, await assertion(), origin, [record])
  assert.equal(v.result, 'Verified')
  assert.equal(v.record?.counter, 2)
})
for (const [name, getResponse] of Object.entries({
  Signature: async () => {
    const r = await assertion()
    if (r.signature) r.signature[r.signature.length - 1] ^= 1
    return r
  },
  Challenge: () => assertion(5, { challenge: random() }),
  Origin: () => assertion(5, { origin: 'https://different.example' }),
  'RP ID hash': () => assertion(5, {}, new Uint8Array(32)),
  'Ceremony type': () => assertion(5, { type: 'webauthn.create' }),
  'User verification': () => assertion(1),
  'User presence': () => assertion(4),
  'Backup flags': () => assertion(21),
  'Credential ID': async () => ({ ...(await assertion()), rawId: uid }),
  'User handle': async () => ({ ...(await assertion()), userHandle: null }),
  'Authenticator data': async () => ({ ...(await assertion()), authenticatorData: raw(1, 2, 3) }),
})) {
  test('rejects invalid ' + name, async () => {
    const r = await verify(get, await getResponse(), origin, [record])
    assert.equal(r.result, 'Rejected')
    assert.equal(r.record, undefined)
    assert.equal(r.checks.find((c) => c.name === name)?.status, 'Failed')
  })
}
test('cross-origin contexts and unexpected credential IDs fail', async () => {
  assert.equal(
    (await verify(get, await assertion(5, { crossOrigin: true }), origin, [record])).result,
    'Rejected',
  )
  const req = request(
    'get',
    { challenge: get.challenge, allowCredentials: [{ type: 'public-key', id: random() }] },
    rp,
  )
  assert.equal((await verify(req, await assertion(), origin, [record])).result, 'Rejected')
  assert.equal((await verify(get, await assertion(), origin, [])).result, 'Rejected')
})
test('counters: zero is allowed, regression warns and preserves the high watermark', async () => {
  for (const counter of [0, 5]) {
    const r = await verify(get, await assertion(5, {}, rpHash, 0), origin, [{ ...record, counter }])
    assert.equal(r.result, 'Verified')
    assert.equal(r.record?.counter, counter)
    assert.equal(
      r.checks.find((c) => c.name === 'Signature counter')?.status,
      counter ? 'Warning' : 'Not applicable',
    )
  }
})
test('unsupported algorithms are explicit', async () => {
  await assert.rejects(verifySignature(key, -9876, raw(1), raw(2)), Unsupported)
  const r = await verify(get, await assertion(), origin, [{ ...record, alg: -9876 }])
  assert.equal(r.result, 'Unsupported')
  assert.equal(r.record, undefined)
  assert.equal(algorithm(-51)?.curve, 'P-384')
})
test('rejects malformed or duplicate CBOR, malformed authenticator data and incorrect DER', () => {
  for (const b of [
    raw(),
    raw(0xa1),
    raw(0xbf),
    raw(0xa2, 1, 1, 1, 2),
    raw(0xa0, 1),
    raw(0x5a, 255, 255, 255, 255),
  ])
    assert.throws(() => decodeMap(b))
  assert.throws(() => readCBOR(new Uint8Array(50).fill(0x81)))
  assert.throws(() => parseAuth(new Uint8Array(20)))
  for (const f of [1, 65, 129]) assert.throws(() => parseAuth(join(rpHash, raw(f, 0, 0, 0, 0, 255))))
  const ext = parseAuth(join(rpHash, raw(129, 0, 0, 0, 0), cbor(new Map([['credProtect', 3]]))))
  assert.equal(ext.extensions?.get('credProtect'), 3)
  assert.match(diagnostic(key), /h'/)
  const s = bytes(random(64))
  assert.deepEqual(ecdsaBytes(der(s), 32), s)
  assert.deepEqual(ecdsaBytes(s, 32, 'raw'), s)
  for (const bad of [raw(0x30, 1, 0), join(der(s), raw(1)), raw(0x30, 6, 2, 1, 128, 2, 1, 1)])
    assert.throws(() => ecdsaBytes(bad, 32))
})
test('public archives validate RP, COSE, bounds, unknown fields and duplicates', async () => {
  assert.deepEqual(await validateArchive(archive([record]), rp), [record])
  for (const change of [
    { rpId: 'example.com' },
    { counter: -1 },
    { secret: 1 },
    { cose: 'AQ' },
    { id: '?' },
    { alg: -999 },
    { bs: true },
  ]) {
    await assert.rejects(validateArchive(archive([{ ...record, ...change }]), rp))
  }
  await assert.rejects(validateArchive(archive([record, record]), rp))
})
test('request conversion enforces host, PRF BufferSources and largeBlob rules', () => {
  assert.throws(() => request('get', { challenge: random(), rpId: 'rskey.dev' }, rp))
  assert.throws(() => request('get', { challenge: 'a' }, rp))
  assert.throws(() =>
    request('get', { challenge: random(), extensions: { largeBlob: { write: 'YQ' } } }, rp),
  )
  const r = request('get', { challenge: random(), extensions: { prf: { eval: { first: random() } } } }, rp)
  assert.deepEqual(JSON.parse(json(r.options)), { ...r.raw, timeout: 60000 })
})
test('redacted diagnostics never include IDs, challenge, error details or PRF results', async () => {
  const hash = await assertion()
  const secret = random()
  const data = JSON.stringify(
    diagnosticReport({}, [
      { time: 'today', req: create, res: hash, report: registered, secret, error: explain(Error(secret)) },
    ]),
  )
  for (const s of [secret, base.id, record.username, record.userId, record.cose, create.challenge])
    assert(!data.includes(s))
})
test('ML-DSA-44 checks valid and changed messages using the local library', async () => {
  const { ml_dsa44 } = await import('@noble/post-quantum/ml-dsa.js')
  const { secretKey, publicKey } = ml_dsa44.keygen()
  const k: Fields = new Map<number, number | Bytes>([
    [1, 7],
    [3, -48],
    [-1, publicKey],
  ])
  const sig = ml_dsa44.sign(raw(1), secretKey)
  assert(await verifySignature(k, -48, sig, raw(1)))
  assert(!(await verifySignature(k, -48, sig, raw(2))))
})

test('ES256K verifies a DER signature with the local fallback', async () => {
  const { secp256k1 } = await import('@noble/curves/secp256k1.js')
  const { secretKey } = secp256k1.keygen()
  const pub = secp256k1.getPublicKey(secretKey, false)
  const cose: Fields = new Map<number, Bytes | number>([
    [1, 2],
    [3, -47],
    [-1, 8],
    [-2, pub.slice(1, 33)],
    [-3, pub.slice(33)],
  ])
  const signature = der(secp256k1.sign(raw(1), secretKey))
  assert(await verifySignature(cose, -47, signature, raw(1)))
  assert(!(await verifySignature(cose, -47, signature, raw(2))))
})
test('RSA PKCS#1 and RSA-PSS verify with the declared hash', async () => {
  for (const [name, id] of [
    ['RSASSA-PKCS1-v1_5', -257],
    ['RSA-PSS', -37],
  ] as const) {
    const algo = {
      name,
      hash: 'SHA-256',
      modulusLength: 2048,
      publicExponent: raw(1, 0, 1),
      saltLength: 32,
    }
    const keys = await crypto.subtle.generateKey(algo, true, ['sign', 'verify'])
    const pub = await crypto.subtle.exportKey('jwk', keys.publicKey)
    const cose: Fields = new Map<number, Bytes | number>([
      [1, 3],
      [3, id],
      [-1, bytes(pub.n)],
      [-2, bytes(pub.e)],
    ])
    const sig = new Uint8Array(await crypto.subtle.sign(algo, keys.privateKey, raw(1)))
    assert(await verifySignature(cose, id, sig, raw(1)))
    assert(!(await verifySignature(cose, id, sig, raw(2))))
  }
})
test('Ed25519 and both COSE labels use the same signature bytes', async () => {
  const { ed25519 } = await import('@noble/curves/ed25519.js')
  const { publicKey, secretKey } = ed25519.keygen()
  const sig = ed25519.sign(raw(1), secretKey)
  for (const id of [-8, -19]) {
    const cose: Fields = new Map<number, Bytes | number>([
      [1, 1],
      [3, id],
      [-1, 6],
      [-2, publicKey],
    ])
    assert(await verifySignature(cose, id, sig, raw(1)))
    assert(!(await verifySignature(cose, id, sig, raw(2))))
  }
})

test('FIDO U2F, Apple binding and an independent X.509 anchor', async () => {
  const { checkAnchor, checkPath } = await import('../src/certificates.ts')
  const {
    X509CertificateGenerator: gen,
    BasicConstraintsExtension,
    Extension,
  } = await import('@peculiar/x509')
  const signingAlgorithm = { name: 'ECDSA', hash: 'SHA-256' }
  const ca = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])
  const issuer = 'CN=Test CA'
  const root = await gen.createSelfSigned({
    name: issuer,
    keys: ca,
    signingAlgorithm,
    extensions: [new BasicConstraintsExtension(true, 0, true)],
  })
  const data = join(rpHash, raw(69, 0, 0, 0, 0), new Uint8Array(16), raw(0, id.length), id, cbor(key))
  const clientDataJSON = utf(
    JSON.stringify({ type: 'webauthn.create', challenge: create.challenge, origin }),
  )
  const digest = await sha256(clientDataJSON)
  const nonce = join(raw(0x30, 36, 0xa1, 34, 4, 32), await sha256(join(data, digest)))
  const issue = (publicKey = pair.publicKey, signingKey = ca.privateKey, ext = nonce) =>
    gen.create({
      subject: 'CN=Test leaf',
      issuer,
      publicKey,
      signingKey,
      signingAlgorithm,
      extensions: [
        new BasicConstraintsExtension(false, undefined, true),
        new Extension('1.2.840.113635.100.8.2', false, ext),
      ],
    })
  const leaf = await issue()
  const pem = root.toString('pem')
  const cert = new Uint8Array(leaf.rawData)
  assert.ok(await checkAnchor([cert], pem))
  await assert.rejects(
    checkAnchor([cert], (await issue()).toString('pem')),
    /issuer mismatch|Repeated certificate|CA constraint/,
  )
  await assert.rejects(checkPath([leaf, root], new Date(0)), /validity period/)
  const bad = await issue(pair.publicKey, pair.privateKey)
  await assert.rejects(checkPath([bad, root]), /Invalid certificate signature/)
  const message = join(raw(0), rpHash, digest, id, raw(4), bytes(jwk.x), bytes(jwk.y))
  const sig = der(new Uint8Array(await crypto.subtle.sign(signingAlgorithm, pair.privateKey, message)))
  const checkFormat = (fmt: string, der: Bytes) => {
    const statement = new Map<string, unknown>([['x5c', [der]]])
    if (fmt === 'fido-u2f') statement.set('sig', sig)
    const attestationObject = cbor(
      new Map<string, unknown>([
        ['fmt', fmt],
        ['authData', data],
        ['attStmt', statement],
      ]),
    )
    return verify(create, { ...base, attestationObject, clientDataJSON }, origin, [])
  }
  const u2f = await checkFormat('fido-u2f', cert)
  assert.equal(u2f.result, 'Registered', json(u2f.checks))
  assert.equal(u2f.checks.find((c) => c.name === 'Attestation trust')?.status, 'Not evaluated')
  sig[sig.length - 1] ^= 1
  const broken = await checkFormat('fido-u2f', cert)
  assert.equal(broken.record, undefined)
  assert.equal(
    broken.checks.find((c) => c.name === 'Attestation signature')?.detail,
    'Invalid U2F signature',
  )
  const apple = await checkFormat('apple', cert)
  assert.equal(
    apple.checks.find((c) => c.name === 'Apple nonce and public key')?.status,
    'Passed',
    json(apple.checks),
  )
  assert.equal(apple.result, 'Unsupported')
  assert.equal(apple.record, undefined)
  const other = await checkFormat('apple', new Uint8Array((await issue(ca.publicKey)).rawData))
  assert.equal(
    other.checks.find((c) => c.name === 'Attestation signature')?.detail,
    'Apple credential key mismatch',
  )
  nonce[nonce.length - 1] ^= 1
  const wrong = await checkFormat('apple', new Uint8Array((await issue()).rawData))
  assert.equal(wrong.checks.find((c) => c.name === 'Attestation signature')?.detail, 'Invalid Apple nonce')
})

test('importing an assertion ignores claimed verification, account binding and extension secrets', async () => {
  const { decodeResponse } = await import('../src/response.ts')
  const { rawResponse } = await import('../src/session.ts')
  const fake = random()
  const data = rawResponse(await assertion())
  const response = { ...data, clientExtensionResults: { prf: { results: { first: fake } }, other: fake } }
  const op = await decodeResponse(
    json({ response, result: 'Verified', checks: [{ name: fake }], request: { user: fake } }),
  )
  assert.equal(op.report?.result, 'Decoded')
  assert.equal(op.report?.record, undefined)
  assert.equal(op.secret, undefined)
  assert.equal(json(op).includes(fake), false)
  assert.deepEqual(diagnosticReport({}, [op]).operations, [])
  await assert.rejects(decodeResponse(json({ ...data, id: random() })), /IDs do not match/)
  await assert.rejects(
    decodeResponse(json({ ...data, response: { ...data.response, authenticatorData: 'AQ' } })),
    /authenticatorData/,
  )
})
