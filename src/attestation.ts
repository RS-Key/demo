// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { type Bytes, b64, bytes, check, hex, join, sha256 } from './bytes.ts'
import type { X509Certificate } from '@peculiar/x509'
import { verifySignature, Unsupported } from './algorithms.ts'
import { binary, type Attestation, type Auth } from './protocol.ts'
import type { Report, Step } from './verify.ts'

export async function checkAttestation(out: Report, auth: Auth, att: Attestation, clientHash: Bytes) {
  const { fmt, statement, certs } = att
  const message = join(auth.raw, clientHash)
  const cred = auth.attested
  check(cred, 'Missing attested credential')
  const step = (name: string, status: Step['status'], detail = '') =>
    out.checks.push({ name, status, detail })
  let stage = 'Certificate parsing'
  try {
    let leaf: X509Certificate | undefined
    if (certs.length) {
      await import('reflect-metadata')
      const { parseChain, checkPath, describe } = await import('./certificates.ts')
      const path = parseChain(certs)
      leaf = path[0]
      out.certificates = path.map(describe)
      step(stage, 'Passed', certs.length + ' certificate(s)')
      stage = 'Certificate chain'
      await checkPath(path)
      const linked = path.length > 1 || path[0].issuer === path[0].subject
      step(
        stage,
        linked ? 'Passed' : 'Not evaluated',
        linked
          ? 'Presented links and dates checked. No root or revocation policy applied.'
          : 'Issuer missing. Leaf constraints and dates checked.',
      )
    } else step('Certificate chain', 'Not applicable')
    step('Attestation trust', 'Not evaluated', 'No trusted roots configured')
    stage = 'Attestation signature'
    const spki = out.certificates?.[0]?.spki as Bytes | undefined
    if (fmt === 'none') {
      check(statement.size === 0, 'Unexpected statement for none')
      step(stage, 'Not applicable', 'No attestation signature')
    } else if (fmt === 'packed') {
      const id = statement.get('alg')
      check(
        typeof id === 'number' && !statement.has('ecdaaKeyId'),
        'Invalid or unsupported packed statement',
      )
      if (!spki) check(id === cred.alg, 'Self-attestation algorithm mismatch')
      check(
        await verifySignature(spki ?? cred.key, id, binary(statement.get('sig'), 'signature'), message),
        'Invalid packed signature',
      )
      step(stage, 'Passed', spki ? 'Packed certificate signature' : 'Packed self-attestation')
    } else if (fmt === 'fido-u2f') {
      check(
        certs.length === 1 && spki && cred.alg === -7 && cred.key.get(-1) === 1,
        'Expected a U2F certificate and ES256 credential',
      )
      check(/^0{8}-0000-0000-0000-0{12}$/.test(cred.aaguid), 'Expected a zero U2F AAGUID')
      const point = join(new Uint8Array([4]), binary(cred.key.get(-2), 'x'), binary(cred.key.get(-3), 'y'))
      const signed = join(new Uint8Array([0]), auth.rpHash, clientHash, bytes(cred.id), point)
      check(
        await verifySignature(spki, -7, binary(statement.get('sig'), 'U2F signature'), signed),
        'Invalid U2F signature',
      )
      step(stage, 'Passed', 'FIDO U2F registration')
    } else if (fmt === 'apple') {
      check(spki && cred.alg === -7, 'Expected an Apple certificate and ES256 credential')
      const nonce = leaf?.getExtension('1.2.840.113635.100.8.2')
      check(
        nonce && hex(new Uint8Array(nonce.value)) === '3024a1220420' + hex(await sha256(message)),
        'Invalid Apple nonce',
      )
      const key = await crypto.subtle.importKey(
        'spki',
        spki,
        { name: 'ECDSA', namedCurve: 'P-256' },
        true,
        ['verify'],
      )
      const jwk = await crypto.subtle.exportKey('jwk', key)
      check(
        jwk.x === b64(binary(cred.key.get(-2), 'x')) && jwk.y === b64(binary(cred.key.get(-3), 'y')),
        'Apple credential key mismatch',
      )
      step('Apple nonce and public key', 'Passed')
      step(stage, 'Unsupported', 'Apple requires an independently trusted issuer. Inspection only.')
    } else step(stage, 'Unsupported', fmt + ' attestation was parsed only')
  } catch (e) {
    step(
      stage,
      e instanceof Unsupported || (e instanceof DOMException && e.name === 'NotSupportedError')
        ? 'Unsupported'
        : 'Failed',
      e instanceof Error ? e.message : 'Malformed attestation',
    )
  }
}
