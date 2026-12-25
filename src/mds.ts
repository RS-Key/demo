// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { check, bytes, text, utf, type Bytes, object, hex, sha256 } from './bytes.ts'
import { checkPath, parseChain } from './certificates.ts'
import { SubjectAlternativeNameExtension, ExtendedKeyUsageExtension, X509Crl } from '@peculiar/x509'

// SHA-256 of the GlobalSign Root R46 SPKI, including its cross-signed form.
const r46 = 'ae7f962cb9e6a7dbf7b833fb18fa9b71a89175df949c232b6a9ef7cb3df2bbfc'
const max = 24 * 1024 * 1024

export async function verifyMDS(jwt: string, revocation: Bytes[], now = new Date()) {
  check(
    jwt.length <= max && revocation.length === 2 && revocation.every((r) => r.length <= max),
    'Expected one MDS JWT and two issuer CRLs',
  )
  const [h, p, s, extra] = jwt.trim().split('.', 4)
  check(h && p && s && extra === undefined && /^[A-Za-z0-9_-]+$/.test(p), 'Invalid MDS compact JWS')
  const header: unknown = JSON.parse(text(bytes(h, 'Header', 1, 32768)))
  check(
    object(header) &&
      header.alg === 'RS256' &&
      !('x5u' in header) &&
      !('crit' in header) &&
      !('b64' in header) &&
      Array.isArray(header.x5c) &&
      header.x5c.length === 3,
    'Unsupported MDS signing profile',
  )
  const chain = parseChain(
    header.x5c.map((c) => {
      check(typeof c === 'string', 'Invalid signer chain')
      return Uint8Array.from(atob(c), (ch) => ch.charCodeAt(0))
    }),
  )
  const [leaf, , root] = chain
  check(hex(await sha256(new Uint8Array(root.publicKey.rawData))) === r46, 'Unknown MDS root')
  await checkPath(chain, now)
  check(
    leaf
      .getExtension(SubjectAlternativeNameExtension)
      ?.names.items.some((n) => n.type === 'dns' && n.value === 'mds.fidoalliance.org') &&
      leaf.getExtension(ExtendedKeyUsageExtension)?.usages.includes('1.3.6.1.5.5.7.3.1'),
    'Unexpected MDS signer',
  )
  const crls = revocation.map((data) => new X509Crl(data))
  for (const [i, issuer] of chain.slice(1).entries()) {
    const crl = crls.find((c) => c.issuer === issuer.subject)
    check(
      crl &&
        crl.thisUpdate <= now &&
        crl.nextUpdate &&
        crl.nextUpdate > now &&
        crl.extensions.every((e) => !e.critical),
      'Missing, expired or unsupported issuer CRL',
    )
    check(await crl.verify({ publicKey: issuer.publicKey }), 'Invalid CRL signature')
    check(!crl.findRevoked(chain[i]), 'Revoked MDS signer')
  }
  const key = await crypto.subtle.importKey(
    'spki',
    leaf.publicKey.rawData,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  )
  check(
    await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, bytes(s, 'Signature', 1, 1024), utf(h + '.' + p)),
    'Invalid MDS signature',
  )
  const payload: unknown = JSON.parse(text(bytes(p, 'Payload', 1, max)))
  check(
    object(payload) &&
      typeof payload.no === 'number' &&
      Number.isSafeInteger(payload.no) &&
      typeof payload.legalHeader === 'string' &&
      typeof payload.nextUpdate === 'string' &&
      Array.isArray(payload.entries),
    'Invalid MDS payload',
  )
  const deadline = Date.parse(payload.nextUpdate)
  check(deadline > now.getTime(), 'MDS update due. Download the latest BLOB.')
  const expires = Math.min(
    deadline,
    ...crls.map((c) => Number(c.nextUpdate)),
    ...chain.map((c) => Number(c.notAfter)),
  )
  const models = new Map<
    string,
    { name: string; status: string; protocols: string; algorithms: string; roots: number }
  >()
  for (const entry of payload.entries) {
    if (!entry.aaguid) continue
    const m = entry.metadataStatement
    check(
      typeof entry.aaguid === 'string' && entry.aaguid === m?.aaguid && !models.has(entry.aaguid),
      'Invalid metadata identifier',
    )
    models.set(entry.aaguid, {
      name: m.description,
      status: entry.statusReports
        .map((s: { status: string; effectiveDate?: string }) => s.status + ' ' + (s.effectiveDate ?? ''))
        .join(' · '),
      protocols: m.authenticatorGetInfo?.versions?.join(', '),
      algorithms: m.authenticationAlgorithms?.join(', '),
      roots: m.attestationRootCertificates?.length,
    })
  }
  return { serial: payload.no, expires, legal: payload.legalHeader, models }
}
