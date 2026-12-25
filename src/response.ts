// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { b64, bytes, check, object, sha256, text, type Dict } from './bytes.ts'
import { parseAuth, parseAttestation } from './protocol.ts'
import { checkAttestation } from './attestation.ts'
import { importKey, Unsupported } from './algorithms.ts'
import type { Report, ResponseData } from './verify.ts'
import type { Operation } from './session.ts'
import { filePicker } from './files.ts'
import { actions, button, dialog, el, errorBox, field, note } from './ui.ts'

const limit = 2 * 1024 * 1024

function extensionSummary(x: unknown) {
  const result: Dict = {}
  if (object(x)) {
    for (const name of ['credBlob', 'hmacCreateSecret', 'minPinLength', 'appid']) {
      if (typeof x[name] === 'boolean') result[name] = x[name]
    }
    if (object(x.credProps) && typeof x.credProps.rk === 'boolean')
      result.credProps = { rk: x.credProps.rk }
    if (object(x.prf))
      result.prf = {
        enabled: typeof x.prf.enabled === 'boolean' ? x.prf.enabled : undefined,
        results: '[omitted]',
      }
    if (object(x.largeBlob))
      result.largeBlob = Object.fromEntries(
        ['written', 'supported']
          .filter((k) => typeof (x.largeBlob as Dict)[k] === 'boolean')
          .map((k) => [k, (x.largeBlob as Dict)[k]]),
      )
  }
  return result
}

// Never import an asserted verdict, trace, request, PRF result or storage record.
export async function decodeResponse(source: string): Promise<Operation> {
  check(source.length <= limit && new Blob([source]).size <= limit, 'Response exceeds 2 MiB')
  const value: unknown = JSON.parse(source)
  check(object(value), 'Expected a public key credential')
  const credential = object(value.response) && object(value.response.response) ? value.response : value
  const r = credential.response
  check(
    object(r) && credential.type === 'public-key',
    'Expected PublicKeyCredential.toJSON() or a full operation',
  )
  const rawId = bytes(credential.rawId ?? credential.id, 'Credential ID', 1, 1023)
  const id = b64(rawId)
  check(id === credential.id, 'Credential IDs do not match')
  const clientDataJSON = bytes(r.clientDataJSON, 'clientDataJSON', 1, 65536)
  const client: unknown = JSON.parse(text(clientDataJSON))
  check(
    object(client) && typeof client.origin === 'string' && typeof client.challenge === 'string',
    'Invalid client data',
  )
  const kind = r.attestationObject !== undefined ? 'create' : 'get'
  check(client.type === 'webauthn.' + kind, 'Unexpected ceremony type')
  const attachment = credential.authenticatorAttachment
  const res: ResponseData = {
    id,
    rawId,
    clientDataJSON,
    type: 'public-key',
    attachment: attachment === 'platform' || attachment === 'cross-platform' ? attachment : null,
    transports: [],
    extensions: extensionSummary(credential.clientExtensionResults),
  }
  const report: Report = {
    client: {
      type: client.type,
      origin: client.origin,
      challenge: client.challenge,
      ...(typeof client.crossOrigin === 'boolean' ? { crossOrigin: client.crossOrigin } : {}),
      ...(typeof client.topOrigin === 'string' ? { topOrigin: client.topOrigin } : {}),
    },
    checks: [],
    result: 'Decoded',
  }
  const checks = report.checks
  if (kind === 'create') {
    check(r.signature === undefined, 'Ambiguous credential response')
    res.attestationObject = bytes(r.attestationObject, 'attestationObject', 1)
    const att = parseAttestation(res.attestationObject)
    report.att = att
    const auth = parseAuth(att.authData)
    report.auth = auth
    const cred = auth.attested
    check(cred && cred.id === id, 'Missing or mismatched attested credential')
    report.algorithm = cred.alg
    await checkAttestation(report, auth, att, await sha256(clientDataJSON))
    try {
      await importKey(cred.key)
      checks.push({ name: 'COSE public key', status: 'Passed', detail: '' })
    } catch (e) {
      checks.push({
        name: 'COSE public key',
        status: e instanceof Unsupported ? 'Unsupported' : 'Failed',
        detail: String(e),
      })
    }
  } else {
    res.authenticatorData = bytes(r.authenticatorData, 'authenticatorData', 37, 131072)
    res.signature = bytes(r.signature, 'signature', 1, 131072)
    res.userHandle = r.userHandle == null ? null : bytes(r.userHandle, 'userHandle', 1, 64)
    report.auth = parseAuth(res.authenticatorData)
    check(!report.auth.flags.AT, 'Unexpected attested credential in assertion')
    checks.push({ name: 'Signature', status: 'Not evaluated', detail: 'No external credential binding' })
  }
  checks.push({ name: 'Origin, challenge and RP ID', status: 'Not evaluated', detail: 'No local request' })
  return {
    time: new Date().toISOString(),
    imported: true,
    req: { kind, raw: {}, offered: [] },
    res,
    report,
  }
}

export function importPanel(onImport: (op: Operation) => void) {
  const raw = el('textarea')
  raw.maxLength = limit
  raw.rows = 6
  raw.spellcheck = false
  const file = filePicker('Response file', 1, 'or drop a JSON file here', '.json,application/json')
  const message = el('div')
  const run = button(
    'Decode response',
    async () => {
      file.node.disabled = raw.disabled = run.disabled = true
      try {
        const selected = file.files[0]
        check(!selected || !raw.value.trim(), 'Choose a file or paste JSON, one at a time.')
        check(!selected || selected.size <= limit, 'Response exceeds 2 MiB')
        const op = await decodeResponse(selected ? await selected.text() : raw.value)
        if (box.open && box.isConnected) {
          box.close()
          onImport(op)
        }
      } catch (e) {
        message.replaceChildren(errorBox(String(e)))
      } finally {
        file.node.disabled = raw.disabled = run.disabled = false
      }
    },
    'button primary',
  )
  const box = dialog(
    'Import WebAuthn response',
    note(
      'Paste PublicKeyCredential.toJSON() or open a full operation (up to 2 MiB). Decoded locally for this tab. No saved credentials or counters change.',
    ),
    field('Response JSON', raw),
    file.node,
    actions(run),
    message,
  )
}
