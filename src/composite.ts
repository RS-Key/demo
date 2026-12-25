// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { type Bytes, check, join, utf } from './bytes.ts'

// draft-ietf-jose-pq-composite-sigs-07, tables 5 and 6. These IDs are provisional.
function suite(id: number, level: 44 | 65 | 87, curve: 'ES256' | 'ES384' | 'Ed25519') {
  const traditional = curve === 'Ed25519' ? curve : 'ECDSA-P' + curve.slice(2)
  const hash = level === 44 && curve === 'ES256' ? 'SHA-256' : 'SHA-512'
  const context = utf('COMPSIG-MLDSA' + level + '-' + traditional + '-' + hash.replace('-', ''))
  const point = curve === 'Ed25519' ? 32 : curve === 'ES256' ? 65 : 97
  return { id, level, curve, context, hash, point, name: 'ML-DSA-' + level + '-' + curve }
}
export const suites = [
  suite(-54, 44, 'ES256'),
  suite(-55, 65, 'ES256'),
  suite(-56, 65, 'ES384'),
  suite(-57, 87, 'ES384'),
  suite(-58, 44, 'Ed25519'),
]
type Suite = (typeof suites)[number]

async function primitives(s: Suite) {
  const { ml_dsa44, ml_dsa65, ml_dsa87 } = await import('@noble/post-quantum/ml-dsa.js')
  const pq = { 44: ml_dsa44, 65: ml_dsa65, 87: ml_dsa87 }[s.level]
  const { p256, p384 } = await import('@noble/curves/nist.js')
  const { ed25519 } = await import('@noble/curves/ed25519.js')
  const ec = s.curve === 'ES256' ? p256 : p384
  return { pq, ec, ed25519 }
}

export async function checkComposite(s: Suite, key: Bytes) {
  const { ec, ed25519 } = await primitives(s)
  const point = key.slice(-s.point)
  if (s.curve === 'Ed25519') {
    const p = ed25519.Point.fromBytes(point, false)
    check(!p.isSmallOrder() && p.isTorsionFree(), 'Invalid Ed25519 point')
  } else check(point[0] === 4 && ec.utils.isValidPublicKey(point, false), 'Invalid uncompressed EC point')
}

// RFC 10073, with an empty application context. Both components sign this representative.
async function representative(s: Suite, message: Bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest(s.hash, message))
  return join(utf('CompositeAlgorithmSignatures2025'), s.context, new Uint8Array([0]), digest)
}
export async function verifyComposite(s: Suite, key: Bytes, sig: Bytes, message: Bytes) {
  await checkComposite(s, key)
  const { pq, ec, ed25519 } = await primitives(s)
  const at = pq.lengths.signature
  check(at && sig.length > at, 'Truncated composite signature')
  const rep = await representative(s, message)
  const first = pq.verify(sig.slice(0, at), rep, key.slice(0, -s.point), { context: s.context })
  const tail = sig.slice(at)
  const point = key.slice(-s.point)
  const second =
    s.curve === 'Ed25519'
      ? tail.length === 64 && ed25519.verify(tail, rep, point, { zip215: false })
      : ec.verify(tail, rep, point, { format: 'der', lowS: false })
  return first && second
}

export async function probeComposite(s: Suite, message: Bytes) {
  const { pq, ec, ed25519 } = await primitives(s)
  const rep = await representative(s, message)
  const pair = pq.keygen()
  try {
    const ed = s.curve === 'Ed25519'
    const secret = (ed ? ed25519 : ec).utils.randomSecretKey()
    try {
      const pub = ed ? ed25519.getPublicKey(secret) : ec.getPublicKey(secret, false)
      const part = ed ? ed25519.sign(rep, secret) : ec.sign(rep, secret, { format: 'der' })
      const first = pq.sign(rep, pair.secretKey, { context: s.context })
      return (await verifyComposite(s, join(pair.publicKey, pub), join(first, part), message))
        ? 'Local composite'
        : 'Failed'
    } finally {
      secret.fill(0)
    }
  } finally {
    pair.secretKey.fill(0)
  }
}
