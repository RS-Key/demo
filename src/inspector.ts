// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { type Bytes, type Dict, b64, hex, json } from './bytes.ts'
import { type Value, type Segment, diagnostic } from './protocol.ts'
import { type Operation, rawResponse } from './session.ts'
import { label } from './algorithms.ts'
import {
  actions,
  button,
  code,
  copy,
  details,
  el,
  errorBox,
  facts,
  icon,
  link,
  note,
  recordView,
  save,
  radio,
  radioGroup,
} from './ui.ts'

const names = {
  UP: 'User presence',
  UV: 'User verification',
  BE: 'Backup eligible',
  BS: 'Backed up',
  AT: 'Attested credential data',
  ED: 'Extension data',
}
const limits: Record<string, string> = {
  prf: 'PRF evaluation may require user verification. Outputs are hidden and excluded from exports.',
  largeBlob: 'Read and write are separate operations. A write requires one allowed credential.',
  credentialProtectionPolicy:
    'Protection is applied by the authenticator. The browser may not return a policy.',
  enforceCredentialProtectionPolicy: 'Only effective with an explicit protection policy.',
  minPinLength: 'The authenticator can restrict reporting to approved RP IDs.',
  credProps: 'The browser may report discoverability in rk.',
  credBlob: 'The authenticator sets the maximum size.',
  getCredBlob: 'Reading a credential blob can require user verification.',
  hmacCreateSecret: 'Browser support varies. Use PRF for browser-based evaluation.',
}
function extensions(op: Operation) {
  const input = (op.req.raw.extensions as Dict) ?? {}
  const output = op.res?.extensions ?? {}
  const device = op.report?.auth?.extensions
  const wrap = el('div', 'stack')
  const keys = new Set([
    ...Object.keys(input),
    ...Object.keys(output),
    ...[...(device?.keys() ?? [])].map(String),
  ])
  for (const key of keys) {
    const returned = output[key] ?? device?.get(key)
    const result =
      returned === undefined
        ? 'No output · inconclusive'
        : returned === false
          ? 'Returned false'
          : 'Output returned'
    wrap.append(
      el(
        'div',
        '',
        el('h3', '', key),
        facts(
          { Result: result, Input: input[key] ?? 'Not requested', Output: returned ?? 'Not returned' },
          true,
        ),
        limits[key] && note(limits[key]),
      ),
    )
  }
  if (!keys.size) wrap.append(note('No extension inputs or outputs.'))
  if (op.secret) {
    const holder = el('div')
    const toggle = button(
      'Reveal PRF output',
      () => {
        if (holder.childElementCount) {
          holder.replaceChildren()
          toggle.textContent = 'Reveal PRF output'
        } else {
          holder.append(code(json(op.secret)))
          toggle.textContent = 'Hide PRF output'
        }
      },
      'minor',
    )
    wrap.append(note('Sensitive value. Hide it before sharing your screen.'), toggle, holder)
  }
  return details('Extensions', wrap)
}
function dump(data: Bytes) {
  const lines = []
  const width = 8
  for (let i = 0; i < data.length; i += width) {
    const line = data.slice(i, i + width)
    lines.push(
      i.toString(16).padStart(6, '0') +
        '  ' +
        Array.from(line, (b) => b.toString(16).padStart(2, '0'))
          .join(' ')
          .padEnd(width * 3 - 1) +
        '  ' +
        Array.from(line, (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join(''),
    )
  }
  return lines.join('\n')
}
function binaryView(
  formats: Map<string, string>,
  name: string,
  raw: Bytes,
  decoded?: unknown,
  cbor?: Value,
  segments?: Segment[],
) {
  const options = ['Hex', 'Base64URL']
  if (decoded !== undefined) options.unshift('JSON')
  if (cbor !== undefined) options.push('CBOR diagnostic')
  const modes = radioGroup(name + ' format', 'formats')
  const view = el('div')
  const clipboard = el('div')
  let mode = formats.get(name) ?? options[0]
  if (!options.includes(mode)) mode = options[0]
  const draw = () => {
    const value =
      mode === 'JSON'
        ? json(decoded)
        : mode === 'Hex'
          ? dump(raw)
          : mode === 'Base64URL'
            ? b64(raw)
            : diagnostic(cbor as Value)
    clipboard.replaceChildren(copy(() => (mode === 'Hex' ? hex(raw) : value), 'Copy ' + mode))
    view.classList.toggle('hex', mode === 'Hex')
    view.replaceChildren(code(value))
  }
  for (const format of options) {
    modes.append(
      radio(
        name,
        format,
        format === mode,
        () => {
          mode = format
          formats.set(name, mode)
          draw()
        },
        format,
      ),
    )
  }
  const parts = el('div', 'segments')
  for (const field of segments ?? []) {
    const bytes = raw.slice(field.start, field.end)
    parts.append(
      el(
        'div',
        'between',
        el('span', 'mono', field.start + '–' + (field.end - 1)),
        el('span', '', field.name),
        copy(() => hex(bytes), 'Copy hex'),
      ),
    )
  }
  const toolbar = el('div', 'between', modes, clipboard)
  const section = details(
    name + ' · ' + raw.length + ' bytes',
    segments?.length ? parts : null,
    toolbar,
    view,
  )
  section.ontoggle = () => {
    if (section.open && !view.childElementCount) draw()
  }
  return section
}
export function outcome(op: Operation) {
  if (op.error?.name === 'AbortError')
    return { result: 'Cancelled', status: 'Cancelled', tone: 'warn', success: false } as const
  const result = op.error ? 'Operation failed' : (op.report?.result ?? 'No result')
  const success = result === 'Registered' || result === 'Verified'
  const tone = success ? 'success' : result === 'Unsupported' ? 'warn' : 'failure'
  return { result, status: op.error?.name ?? result, success, tone } as const
}
export function summary(op: Operation, playgroundActions?: HTMLElement) {
  const { res, report: r, error, req } = op
  const { result, success, tone } = outcome(op)
  const box = el('div', 'stack')
  const titles = {
    Registered: 'Credential created',
    Verified: 'Signature verified',
    Rejected: playgroundActions ? 'Verification failed' : 'Rejected',
    Unsupported: playgroundActions ? 'Verification unavailable' : 'Unsupported',
    Cancelled: 'Operation cancelled',
    'Operation failed': 'Operation failed',
    'No result': 'No result',
  }
  const heading = el('h2', tone, success && icon('check'), titles[result])
  box.append(playgroundActions ? el('div', 'between', heading, playgroundActions) : heading)
  if (playgroundActions) {
    if (success && r?.record)
      box.append(
        note(
          result === 'Registered'
            ? 'Sign in with the new passkey for ' + r.record.username + '.'
            : 'The signature matches the public key for ' + r.record.username + '.',
        ),
      )
    else if (!error)
      box.append(
        note(
          r?.checks.find((c) => c.status === 'Failed' || c.status === 'Unsupported')?.detail ||
            'Review the verification checks.',
        ),
      )
  }
  if (error) {
    box.append(
      errorBox(error.name + ' · ' + error.message),
      note(error.explanation),
      details('Request parameters', recordView(req.raw)),
    )
  }
  if (r?.auth && res) {
    const flags = r.auth.flags
    box.append(
      facts({
        Algorithm: r.algorithm !== undefined ? label(r.algorithm) : 'Unknown',
        Attachment: res.attachment,
        'User present': flags.UP,
        'User verified': flags.UV,
        Discoverable: r.record?.discoverable,
        'Backup eligible': flags.BE,
        'Backed up': flags.BS,
        Counter: r.auth.counter,
      }),
    )
  }
  if (!playgroundActions && !error && r?.result === 'Registered')
    box.append(
      note(
        'Public key saved locally. Sign in to verify a signature. Attestation trust was not established.',
      ),
    )
  if (!playgroundActions && r?.result === 'Unsupported')
    box.append(note('The response is available for inspection. Verification is incomplete.'))
  if (!playgroundActions && !error && r?.result === 'Verified')
    box.append(note('Verified locally against the saved public key.'))
  if (r) {
    const checks = el('div', 'checks')
    for (const c of r.checks)
      checks.append(
        el(
          'div',
          'check',
          el('span', '', c.name),
          el(
            'strong',
            c.status === 'Passed'
              ? 'success'
              : c.status === 'Failed'
                ? 'failure'
                : c.status === 'Warning'
                  ? 'warn'
                  : 'muted',
            c.status,
          ),
          c.detail && el('small', '', c.detail),
        ),
      )
    const checkList = details('Verification checks', checks)
    checkList.className = 'checks-panel'
    checkList.open = !success || r.checks.some((c) => c.status === 'Warning')
    box.append(checkList)
  }
  return box
}
export function inspect(op: Operation, expanded: Set<string>, formats: Map<string, string>) {
  function remember(key: string, section: HTMLDetailsElement) {
    section.open = expanded.has(key)
    section.addEventListener('toggle', () => {
      if (!section.isConnected) return
      if (section.open) expanded.add(key)
      else expanded.delete(key)
    })
    return section
  }
  function binary(name: string, raw: Bytes, decoded?: unknown, cbor?: Value, segments?: Segment[]) {
    return remember(name, binaryView(formats, name, raw, decoded, cbor, segments))
  }
  const { req, report: r, res } = op
  const panel = el('div', 'stack')
  panel.append(
    el('h2', '', 'Protocol data'),
    facts({
      Ceremony: 'webauthn.' + req.kind,
      'RP ID': req.rp,
      Requested: req.offered.length ? req.offered.map(label).join(', ') : 'Stored credential',
      Returned: r?.auth?.attested ? label(r.auth.attested.alg) : 'Not supplied',
      Mediation: req.kind === 'get' ? req.mediation : 'Not applicable',
    }),
  )
  panel.append(remember('request', details('Raw request', recordView(req.raw))))
  if (res) {
    panel.append(
      remember('response', details('Raw response', recordView(rawResponse(res)))),
      binary('clientDataJSON', res.clientDataJSON, r?.client),
    )
    const a = r?.auth
    if (a) {
      panel.append(
        remember(
          'flags',
          details(
            'Flags and counter',
            facts(
              {
                'RP ID hash': hex(a.rpHash),
                ...Object.fromEntries(
                  Object.entries(names).map(([k, name]) => [
                    k + ' · ' + name,
                    a.flags[k as keyof typeof names],
                  ]),
                ),
                Counter: a.counter,
              },
              true,
            ),
          ),
        ),
      )
      panel.append(
        binary(
          'Authenticator data',
          a.raw,
          {
            rpIdHash: b64(a.rpHash),
            flags: a.flags,
            signCount: a.counter,
            attestedCredentialData: a.attested,
            extensions: a.extensions,
          },
          undefined,
          a.segments,
        ),
      )
    } else if (res.authenticatorData) panel.append(binary('Authenticator data', res.authenticatorData))
    panel.append(binary('Credential ID', res.rawId))
    if (a?.attested) {
      panel.append(
        facts({ AAGUID: a.attested.aaguid }, true),
        binary('COSE public key', a.attested.cose, a.attested.key, a.attested.key),
      )
    }
    if (res.attestationObject)
      panel.append(binary('Attestation object', res.attestationObject, r?.att?.map, r?.att?.map))
    if (r?.att) {
      panel.append(
        remember(
          'statement',
          details(
            'Attestation statement · ' + r.att.fmt,
            recordView(r.att.statement),
            code(diagnostic(r.att.statement)),
          ),
        ),
      )
      r.att.certs.forEach((v, i) => {
        panel.append(binary('X.509 certificate ' + (i + 1), v, r.certificates?.[i]))
      })
    }
    if (res.signature)
      panel.append(
        binary('Signature', res.signature),
        res.userHandle ? binary('User handle', res.userHandle) : note('No user handle returned.'),
      )
  }
  panel.append(remember('extensions', extensions(op)))
  const exportFull = button(
    'Export full operation',
    () => {
      if (
        confirm(
          'This JSON contains account identifiers, public keys and extension data. PRF results stay hidden. Export this private file?',
        )
      ) {
        save('operation', {
          time: op.time,
          request: req.raw,
          mediation: req.mediation,
          response: res ? rawResponse(res) : null,
          checks: r?.checks,
          result: r?.result,
          error: op.error,
        })
      }
    },
    'minor',
    'download',
  )
  panel.append(actions(exportFull, link('Redacted report', '#compatibility', 'minor')))
  return panel
}
