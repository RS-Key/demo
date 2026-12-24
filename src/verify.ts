// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { type Bytes, type Dict, b64, bytes, check, join, object, sha256, text, utf } from './bytes.ts'
import { type Auth, type Attestation, binary, decodeMap, parseAuth, parseAttestation } from './protocol.ts'
import { algorithm, certificate, importKey, label, Unsupported, verifySignature } from './algorithms.ts'
import type { RequestInfo } from './request.ts'
import type { Saved } from './storage.ts'

export interface ResponseData {
  id: string
  rawId: Bytes
  type: string
  attachment: string | null
  transports: string[]
  extensions: Dict
  clientDataJSON: Bytes
  attestationObject?: Bytes
  authenticatorData?: Bytes
  signature?: Bytes
  userHandle?: Bytes | null
}
export function unpack(credential: PublicKeyCredential): ResponseData {
  const r = credential.response
  const base = {
    id: credential.id,
    rawId: new Uint8Array(credential.rawId),
    type: credential.type,
    attachment: credential.authenticatorAttachment ?? null,
    extensions: { ...credential.getClientExtensionResults() },
    clientDataJSON: new Uint8Array(r.clientDataJSON),
  }
  if ('attestationObject' in r) {
    const reg = r as AuthenticatorAttestationResponse
    return {
      ...base,
      transports: reg.getTransports?.() ?? [],
      attestationObject: new Uint8Array(reg.attestationObject),
    }
  }
  const auth = r as AuthenticatorAssertionResponse
  return {
    ...base,
    transports: [],
    authenticatorData: new Uint8Array(auth.authenticatorData),
    signature: new Uint8Array(auth.signature),
    userHandle: auth.userHandle ? new Uint8Array(auth.userHandle) : null,
  }
}
export type Status = 'Passed' | 'Failed' | 'Not applicable' | 'Unsupported' | 'Not evaluated' | 'Warning'
export interface Step {
  name: string
  status: Status
  detail: string
}
export interface Report {
  checks: Step[]
  client?: Dict
  auth?: Auth
  att?: Attestation
  certificates?: Dict[]
  algorithm?: number
  record?: Saved
  result: 'Rejected' | 'Unsupported' | 'Registered' | 'Verified'
}
export async function verify(
  req: RequestInfo,
  res: ResponseData,
  origin: string,
  records: Saved[],
): Promise<Report> {
  const out: Report = { checks: [], result: 'Rejected' }
  const step = (name: string, status: Status, detail = '') => {
    out.checks.push({ name, status, detail })
  }
  const test = (name: string, pass: boolean, reason: string) =>
    step(name, pass ? 'Passed' : 'Failed', pass ? '' : reason)
  const create = req.kind === 'create'
  const record = records.find((r) => r.id === res.id && r.rpId === req.rp)
  let candidate: Saved | undefined
  let stage = 'Client data'
  try {
    const client: unknown = JSON.parse(text(res.clientDataJSON))
    check(object(client), 'Expected a client data object')
    out.client = client
    test(
      'Ceremony type',
      client.type === 'webauthn.' + req.kind && res.type === 'public-key',
      'Unexpected ceremony or credential type',
    )
    test('Challenge', client.challenge === req.challenge, 'Challenge does not match this request')
    test(
      'Origin',
      client.origin === origin &&
        (!('crossOrigin' in client) || client.crossOrigin === false) &&
        (!('topOrigin' in client) || client.topOrigin === origin),
      'Unexpected origin or embedded context',
    )
    if (create) {
      stage = 'Attestation parsing'
      out.att = parseAttestation(binary(res.attestationObject, 'attestation object'))
      step(stage, 'Passed', out.att.fmt)
    }
    stage = 'Authenticator data'
    const auth = parseAuth(out.att?.authData ?? binary(res.authenticatorData, 'authenticator data'))
    out.auth = auth
    const { flags: f, attested } = auth
    check(f.AT === create, 'Unexpected attested credential flag')
    step(stage, 'Passed')
    test('RP ID hash', b64(auth.rpHash) === b64(await sha256(utf(req.rp))), 'RP ID hash mismatch')
    test('User presence', f.UP, 'The UP flag is missing')
    if (req.uv === 'required' || f.UV) test('User verification', f.UV, 'UV was required')
    else step('User verification', 'Not applicable', 'Not required or performed')
    test(
      'Backup flags',
      (!f.BS || f.BE) && (create || !record || record.be === f.BE),
      'Backup eligibility changed or backup state is inconsistent',
    )
    const idOK = res.id === b64(res.rawId) && res.rawId.length > 0 && res.rawId.length <= 1023
    const message = join(auth.raw, await sha256(res.clientDataJSON))
    if (create) {
      const u = req.user,
        att = out.att
      check(attested && att && u, 'Missing attested credential or user')
      test(
        'Credential ID',
        idOK && res.id === attested.id && !record && !req.ids.includes(res.id),
        'ID mismatch or duplicate credential',
      )
      step('User handle', 'Not applicable', 'Supplied at registration')
      step('Signature counter', 'Passed', 'Initial value ' + auth.counter)
      const rk = res.extensions.credProps
      const discoverable = object(rk) && typeof rk.rk === 'boolean' ? rk.rk : null
      if (req.resident && discoverable === false)
        step('Discoverable credential', 'Failed', 'Resident key required')
      out.algorithm = attested.alg
      const requested = req.offered.includes(attested.alg)
      if (!requested && !algorithm(attested.alg))
        step('Credential algorithm', 'Unsupported', 'Unrequested ' + label(attested.alg))
      else test('Credential algorithm', requested, 'Returned algorithm was not requested')
      stage = 'COSE public key'
      await importKey(attested.key)
      step(stage, 'Passed', label(attested.alg))
      const { fmt, statement, certs } = att
      stage = 'Certificate parsing'
      if (certs.length) {
        out.certificates = await Promise.all(certs.map(certificate))
        step(stage, 'Passed', certs.length + ' certificate(s)')
      }
      step(
        'Certificate chain',
        certs.length ? 'Not evaluated' : 'Not applicable',
        certs.length ? 'No path validation performed' : '',
      )
      step('Attestation trust', 'Not evaluated', 'No trusted roots configured')
      stage = 'Attestation signature'
      if (fmt === 'none') {
        check(statement.size === 0, 'Unexpected statement for none')
        step(stage, 'Not applicable', 'No attestation signature')
      } else if (fmt === 'packed') {
        const id = statement.get('alg')
        check(
          typeof id === 'number' && !statement.has('ecdaaKeyId'),
          'Invalid or unsupported packed statement',
        )
        const key = out.certificates?.[0]?.spki as Bytes | undefined
        if (!key) check(id === attested.alg, 'Self-attestation algorithm mismatch')
        test(
          stage,
          await verifySignature(
            key ?? attested.key,
            id,
            binary(statement.get('sig'), 'signature'),
            message,
          ),
          'Invalid packed signature',
        )
      } else step(stage, 'Unsupported', fmt + ' attestation was parsed only')
      candidate = {
        id: res.id,
        userId: u.id,
        username: u.name,
        rpId: req.rp,
        cose: b64(attested.cose),
        alg: attested.alg,
        aaguid: attested.aaguid,
        format: fmt,
        attachment: res.attachment,
        transports: res.transports,
        created: new Date().toISOString(),
        lastUsed: null,
        counter: auth.counter,
        be: f.BE,
        bs: f.BS,
        discoverable,
      }
    } else {
      test(
        'Credential ID',
        idOK && !!record && (!req.ids.length || req.ids.includes(res.id)),
        record
          ? 'Credential is outside the allow list'
          : 'No matching public key saved for this RP. Import it or create a passkey here first.',
      )
      if (record) {
        out.algorithm = record.alg
        test(
          'User handle',
          res.userHandle != null ? b64(res.userHandle) === record.userId : req.ids.length > 0,
          'Missing or mismatched user handle',
        )
        const noCounter = !auth.counter && !record.counter
        step(
          'Signature counter',
          noCounter ? 'Not applicable' : auth.counter > record.counter ? 'Passed' : 'Warning',
          noCounter
            ? 'Both counters are zero'
            : record.counter +
                ' → ' +
                auth.counter +
                (auth.counter <= record.counter ? ' · No increase. Check sync or device state.' : ''),
        )
        stage = 'Signature'
        const key = decodeMap(bytes(record.cose))
        const ok = await verifySignature(key, record.alg, binary(res.signature, 'signature'), message)
        test(stage, ok, 'Signature did not verify with the stored key')
        if (ok)
          candidate = {
            ...record,
            lastUsed: new Date().toISOString(),
            counter: Math.max(record.counter, auth.counter),
            bs: f.BS,
          }
      } else {
        for (const name of ['User handle', 'Signature counter', 'Signature'])
          step(name, 'Not evaluated', 'No local credential')
      }
    }
  } catch (e) {
    const unsupported =
      e instanceof Unsupported || (e instanceof DOMException && e.name === 'NotSupportedError')
    step(
      stage,
      unsupported ? 'Unsupported' : 'Failed',
      e instanceof Error ? e.message : 'Malformed response',
    )
  }
  for (const name of [
    'Ceremony type',
    'Challenge',
    'Origin',
    'Authenticator data',
    'RP ID hash',
    'User presence',
    'User verification',
    'Backup flags',
    'Credential ID',
    'User handle',
    'Signature counter',
    ...(create
      ? [
          'Attestation parsing',
          'Credential algorithm',
          'COSE public key',
          'Attestation signature',
          'Certificate chain',
          'Attestation trust',
        ]
      : ['Signature']),
  ]) {
    if (!out.checks.some((c) => c.name === name)) step(name, 'Not evaluated')
  }
  if (!out.checks.some((c) => c.status === 'Failed')) {
    if (out.checks.some((c) => c.status === 'Unsupported')) out.result = 'Unsupported'
    else if (candidate) {
      out.record = candidate
      out.result = create ? 'Registered' : 'Verified'
    }
  }
  return out
}
