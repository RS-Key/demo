// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { type Bytes, b64, check, join } from './bytes.ts'
import { binary, type Fields } from './protocol.ts'

import { checkComposite, probeComposite, suites, verifyComposite } from './composite.ts'

const sizes = { 44: 1312, 65: 1952, 87: 2592 }
type Family = 'EC' | 'OKP' | 'RSA' | 'PSS' | 'AKP'
export type Algorithm = {
  id: number
  name: string
  family: Family
  size: number
  curve?: string
  crv?: number
  hash: string
  suite?: (typeof suites)[number]
}
function alg(
  id: number,
  name: string,
  family: Family,
  size: number,
  curve?: string,
  crv?: number,
  bits = 256,
): Algorithm {
  return { id, name, family, size, curve, crv, hash: 'SHA-' + bits }
}
// IANA COSE Algorithms and Elliptic Curves registries. IDs stay distinct even for identical verification parameters.
export const algorithms = [
  alg(-7, 'ES256', 'EC', 32, 'P-256', 1),
  alg(-35, 'ES384', 'EC', 48, 'P-384', 2, 384),
  alg(-36, 'ES512', 'EC', 66, 'P-521', 3, 512),
  alg(-9, 'ESP256', 'EC', 32, 'P-256', 1),
  alg(-51, 'ESP384', 'EC', 48, 'P-384', 2, 384),
  alg(-52, 'ESP512', 'EC', 66, 'P-521', 3, 512),
  alg(-8, 'EdDSA', 'OKP', 32, 'Ed25519', 6),
  alg(-19, 'Ed25519', 'OKP', 32, 'Ed25519', 6),
  alg(-53, 'Ed448', 'OKP', 57, 'Ed448', 7),
  ...[256, 384, 512].flatMap((bits, i) => [
    alg(-257 - i, 'RS' + bits, 'RSA', bits / 8, undefined, undefined, bits),
    alg(-37 - i, 'PS' + bits, 'PSS', bits / 8, undefined, undefined, bits),
  ]),
  alg(-47, 'ES256K', 'EC', 32, 'secp256k1', 8),
  alg(-48, 'ML-DSA-44', 'AKP', sizes[44]),
  alg(-49, 'ML-DSA-65', 'AKP', sizes[65]),
  alg(-50, 'ML-DSA-87', 'AKP', sizes[87]),
  ...suites.map((suite) => ({
    ...alg(suite.id, suite.name, 'AKP', sizes[suite.level] + suite.point),
    suite,
  })),
]
export const algorithm = (id: number) => algorithms.find((a) => a.id === id)
export const label = (id: number) => (algorithm(id)?.name ?? 'Unknown') + ' (' + id + ')'
export class Unsupported extends Error {}
export function validateKey(key: Fields) {
  const id = key.get(3)
  check(typeof id === 'number' && Number.isSafeInteger(id), 'Missing algorithm')
  let a = algorithm(id)
  if (!a) throw new Unsupported('No verifier for ' + id)
  if (id === -8 && key.get(-1) === 7) a = algorithm(-53) as Algorithm
  const allowed = [1, 3, -1]
  if (a.family !== 'AKP') allowed.push(-2)
  if (a.family === 'EC') allowed.push(-3)
  check(
    [...key.keys()].every((k) => typeof k === 'number' && allowed.includes(k)),
    'Unexpected or private COSE field',
  )
  if (a.family === 'AKP') {
    check(
      key.get(1) === 7 && binary(key.get(-1), 'AKP public key').length === a.size,
      'Wrong ML-DSA key type or length',
    )
  } else if (a.curve) {
    check(
      key.get(1) === (a.family === 'EC' ? 2 : 1) && key.get(-1) === a.crv,
      'Algorithm and COSE curve disagree',
    )
    check(binary(key.get(-2), 'x').length === a.size, 'Invalid public key width')
    if (a.family === 'EC') check(binary(key.get(-3), 'y').length === a.size, 'Invalid EC ordinate')
  } else {
    const n = binary(key.get(-1), 'modulus'),
      e = binary(key.get(-2), 'exponent')
    check(
      key.get(1) === 3 &&
        n.length >= 256 &&
        n.length <= 1024 &&
        n[0] > 0 &&
        e.length <= 4 &&
        e[0] > 0 &&
        e[e.length - 1] % 2 === 1 &&
        !(e.length === 1 && e[0] === 1),
      'Invalid RSA public key',
    )
  }
  return a
}
function params(a: Algorithm) {
  if (a.family === 'EC') return { name: 'ECDSA', namedCurve: a.curve as string, hash: a.hash }
  if (a.family === 'OKP' || a.family === 'AKP') return { name: a.curve ?? a.name }
  return { name: a.family === 'PSS' ? 'RSA-PSS' : 'RSASSA-PKCS1-v1_5', hash: a.hash, saltLength: a.size }
}
async function localCurve(a: Algorithm) {
  if (a.id === -47) return (await import('@noble/curves/secp256k1.js')).secp256k1
  if (a.curve === 'Ed448') return (await import('@noble/curves/ed448.js')).ed448
  return (await import('@noble/curves/ed25519.js')).ed25519
}
function point(a: Algorithm, key: Fields) {
  const x = binary(key.get(-2), 'x')
  return a.id === -47 ? join(new Uint8Array([4]), x, binary(key.get(-3), 'y')) : x
}
export async function importKey(key: Fields) {
  const a = validateKey(key)
  if (a.suite) {
    await checkComposite(a.suite, binary(key.get(-1), 'Composite key'))
    return
  }
  if (a.family === 'AKP') return
  const part = (n: number) => b64(binary(key.get(n), 'public key field'))
  const jwk = a.curve
    ? { kty: a.family, crv: a.curve, x: part(-2), ...(a.family === 'EC' ? { y: part(-3) } : {}) }
    : { kty: 'RSA', n: part(-1), e: part(-2) }
  try {
    return await crypto.subtle.importKey('jwk', jwk, params(a), false, ['verify'])
  } catch (e) {
    if (
      !(e instanceof DOMException && e.name === 'NotSupportedError' && (a.id === -47 || a.family === 'OKP'))
    )
      throw e
    const fallback = await localCurve(a)
    check(fallback.utils.isValidPublicKey(point(a, key)), 'Invalid public key')
    return undefined
  }
}

// WebAuthn ECDSA carries DER SEQUENCE(INTEGER r, INTEGER s). Web Crypto consumes fixed-width r || s.
export function ecdsaBytes(sig: Bytes, width: number, encoding: 'der' | 'raw' = 'der') {
  if (encoding === 'raw') {
    check(sig.length === 2 * width, 'Invalid raw signature length')
    return sig
  }
  let p = 0
  check(sig[p++] === 0x30, 'Expected DER ECDSA sequence')
  const n = sig[p++]
  const len = n === 129 ? sig[p++] : n
  check((n < 128 || (n === 129 && len >= 128)) && len === sig.length - p, 'Invalid DER sequence length')
  const out = new Uint8Array(width * 2)
  for (const off of [0, width]) {
    check(sig[p++] === 2, 'Expected DER integer')
    const size = sig[p++]
    check(
      size > 0 && size <= width + 1 && p + size <= sig.length && sig[p] < 128,
      'Invalid DER integer size or sign',
    )
    const pad = sig[p] === 0 ? 1 : 0
    check((!pad || (size > 1 && sig[p + 1] >= 128)) && size - pad <= width, 'Invalid DER integer padding')
    out.set(sig.slice(p + pad, p + size), off + width - size + pad)
    p += size
  }
  check(p === sig.length, 'Trailing DER data')
  return out
}
async function pq(a: Algorithm) {
  const { ml_dsa44, ml_dsa65, ml_dsa87 } = await import('@noble/post-quantum/ml-dsa.js')
  return a.id === -48 ? ml_dsa44 : a.id === -49 ? ml_dsa65 : ml_dsa87
}
export async function verifySignature(key: Fields | Bytes, id: number, sig: Bytes, message: Bytes) {
  let a = algorithm(id)
  if (!a) throw new Unsupported('No verifier for ' + id)
  if (key instanceof Map) {
    check(key.get(3) === id, 'Signature algorithm does not match the key')
    a = validateKey(key)
  }
  if (a.family === 'AKP') {
    if (!(key instanceof Map))
      throw new Unsupported('ML-DSA attestation certificate verification is unavailable')
    if (a.suite) return verifyComposite(a.suite, binary(key.get(-1), 'Composite key'), sig, message)
    return (await pq(a)).verify(sig, message, binary(key.get(-1), 'ML-DSA public key'))
  }
  const opts = params(a)
  try {
    const pub =
      key instanceof Map
        ? await importKey(key)
        : await crypto.subtle.importKey('spki', key, opts, false, ['verify'])
    if (!pub && key instanceof Map) {
      const curve = await localCurve(a)
      const pubBytes = point(a, key)
      if (a.id === -47) {
        const { secp256k1 } = await import('@noble/curves/secp256k1.js')
        return secp256k1.verify(ecdsaBytes(sig, a.size), message, pubBytes, { lowS: false })
      }
      return curve.verify(sig, message, pubBytes)
    }
    check(pub, 'No public key')
    return await crypto.subtle.verify(opts, pub, a.family === 'EC' ? ecdsaBytes(sig, a.size) : sig, message)
  } catch (e) {
    if (e instanceof DOMException && e.name === 'NotSupportedError')
      throw new Unsupported(a.name + ' unavailable in Web Crypto')
    throw e
  }
}
export async function probe(a: Algorithm) {
  const msg = new Uint8Array([1, 2, 3])
  if (a.suite) return probeComposite(a.suite, msg)
  if (a.family === 'AKP') {
    const dsa = await pq(a)
    const keys = dsa.keygen()
    try {
      return dsa.verify(dsa.sign(msg, keys.secretKey), msg, keys.publicKey) ? 'Local ML-DSA' : 'Failed'
    } finally {
      keys.secretKey.fill(0)
    }
  }
  const p = params(a)
  const spec = { ...p, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }
  let pair: CryptoKeyPair
  try {
    pair = (await crypto.subtle.generateKey(spec, false, ['sign', 'verify'])) as CryptoKeyPair
  } catch (e) {
    if (
      !(e instanceof DOMException && e.name === 'NotSupportedError' && (a.id === -47 || a.family === 'OKP'))
    )
      throw e
    const curve = await localCurve(a)
    const keys = curve.keygen()
    try {
      return curve.verify(curve.sign(msg, keys.secretKey), msg, keys.publicKey)
        ? 'Local curve library'
        : 'Failed'
    } finally {
      keys.secretKey.fill(0)
    }
  }
  const signed = await crypto.subtle.sign(p, pair.privateKey, msg)
  return (await crypto.subtle.verify(p, pair.publicKey, signed, msg)) ? 'Web Crypto' : 'Failed'
}
