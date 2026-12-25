// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import 'reflect-metadata'
import {
  BasicConstraintsExtension,
  KeyUsagesExtension,
  KeyUsageFlags,
  X509Certificate,
} from '@peculiar/x509'
import { b64, check, type Bytes } from './bytes.ts'
import { Unsupported } from './algorithms.ts'

export function parseChain(certs: Bytes[]) {
  return certs.map((der) => new X509Certificate(der))
}

export function describe(cert: X509Certificate) {
  return {
    subject: cert.subject,
    issuer: cert.issuer,
    serial: cert.serialNumber,
    validFrom: cert.notBefore.toISOString(),
    validUntil: cert.notAfter.toISOString(),
    spki: new Uint8Array(cert.publicKey.rawData),
  }
}

// Check the presented path separately from any decision about its root.
export async function checkPath(chain: X509Certificate[], now = new Date()) {
  check(chain.length > 0 && chain.length <= 13, 'Invalid certificate path length')
  const seen = new Set<string>()
  for (const [i, cert] of chain.entries()) {
    const der = b64(new Uint8Array(cert.rawData))
    check(!seen.has(der), 'Repeated certificate')
    seen.add(der)
    check(cert.notBefore <= now && now <= cert.notAfter, 'Certificate outside its validity period')
    for (const ext of cert.extensions) {
      if (ext.critical && !['2.5.29.15', '2.5.29.19'].includes(ext.type))
        throw new Unsupported('Unsupported critical extension ' + ext.type)
    }
    const basic = cert.getExtension(BasicConstraintsExtension)
    const usage = cert.getExtension(KeyUsagesExtension)
    check(i ? basic?.ca : !basic?.ca, 'Invalid CA constraint')
    check(basic?.pathLength === undefined || i - 1 <= basic.pathLength, 'Path length exceeded')
    check(
      !usage || usage.usages & (i ? KeyUsageFlags.keyCertSign : KeyUsageFlags.digitalSignature),
      'Invalid certificate key usage',
    )
    const issuer = chain[i + 1] ?? (cert.subject === cert.issuer ? cert : undefined)
    if (issuer) {
      check(cert.issuer === issuer.subject, 'Certificate issuer mismatch')
      check(await cert.verify({ publicKey: issuer.publicKey, date: now }), 'Invalid certificate signature')
    }
  }
}

export async function checkAnchor(certs: Bytes[], pem: string) {
  check(
    /^-----BEGIN CERTIFICATE-----[a-zA-Z0-9+/=\s]+-----END CERTIFICATE-----$/.test(pem.trim()),
    'Supply one PEM certificate',
  )
  const root = new X509Certificate(pem.trim())
  const chain = parseChain(certs)
  check(chain.length, 'Missing chain')
  const last = chain[chain.length - 1]
  if (b64(new Uint8Array(last.rawData)) !== b64(new Uint8Array(root.rawData))) chain.push(root)
  await checkPath(chain)
  return b64(new Uint8Array(await root.getThumbprint('SHA-256')))
}
