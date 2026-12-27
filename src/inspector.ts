// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { type Bytes, type Dict, b64, hex, json } from './bytes.ts'
import { explorer } from './explorer.ts'
import { scenario } from './scenario.ts'
import { help } from './help.ts'
import { diagnostic } from './protocol.ts'
import { type Operation, rawResponse } from './session.ts'
import { label } from './algorithms.ts'
import {
  actions,
  button,
  checkNotice,
  code,
  details,
  el,
  errorBox,
  facts,
  field,
  icon,
  link,
  note,
  recordView,
  save,
  dialog,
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
export function extensions(op: Operation) {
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
    const returned = Object.hasOwn(output, key) ? output[key] : device?.get(key)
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
        el(
          'h3',
          '',
          key,
          help(
            key === 'prf' || key === 'largeBlob' || key === 'credBlob'
              ? key
              : key === 'getCredBlob'
                ? 'credBlob'
                : 'extensions',
          ),
        ),
        facts(
          {
            Result: result,
            Input: op.imported ? 'Unknown' : (input[key] ?? 'Not requested'),
            Output: returned ?? 'Not returned',
          },
          true,
        ),
        Object.hasOwn(limits, key) && note(limits[key]),
      ),
    )
  }
  if (!keys.size) wrap.append(note('No extension inputs or outputs.'))
  if (op.secret) {
    const holder = el('div', 'prf-output')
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
  return wrap
}
export function outcome(op: Operation) {
  if (op.error?.name === 'AbortError')
    return { result: 'Cancelled', status: 'Cancelled', tone: 'warn', success: false } as const
  const result = op.error ? 'Operation failed' : (op.report?.result ?? 'No result')
  const success = result === 'Registered' || result === 'Verified'
  const tone = op.imported ? 'warn' : success ? 'success' : result === 'Unsupported' ? 'warn' : 'failure'
  return { result, status: op.error?.name ?? result, success, tone } as const
}
function verification(r: NonNullable<Operation['report']>) {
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
  return checks
}
export function resultTitle(op: Operation, playgroundActions = false) {
  const { result, success, tone } = outcome(op)
  const titles = {
    Decoded: 'Imported response · read only',
    Registered: 'Credential created',
    Verified: 'Signature verified',
    Rejected: playgroundActions ? 'Verification failed' : 'Rejected',
    Unsupported: playgroundActions ? 'Verification unavailable' : 'Unsupported',
    Cancelled: 'Operation cancelled',
    'Operation failed': 'Operation failed',
    'No result': 'No result',
  }
  return el('h2', tone, success && icon('check'), titles[result])
}
export function summary(op: Operation, playgroundActions?: HTMLElement) {
  const { res, report: r, error, req } = op
  const { result, success } = outcome(op)
  const box = el('div', 'stack')
  if (playgroundActions) box.append(el('div', 'between', resultTitle(op, true), playgroundActions))
  if (op.imported)
    box.append(
      note(
        'Decoded from an external file or paste. No local request, account binding or storage update. Client extension results are summarized.',
      ),
    )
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
    const tone = result === 'Cancelled' ? 'warning' : 'error'
    box.append(errorBox(error.name + ' · ' + error.message, tone), note(error.explanation))
    if (playgroundActions) box.append(details('Request parameters', recordView(req.raw)))
  }
  if (r?.auth && res) {
    const flags = r.auth.flags
    box.append(
      facts(
        {
          Algorithm: r.algorithm !== undefined ? label(r.algorithm) : 'Unknown',
          Attachment: res.attachment,
          'User present': flags.UP,
          'User verified': flags.UV,
          Discoverable: r.record?.discoverable,
          'Backup eligible': flags.BE,
          'Backed up': flags.BS,
          Counter: r.auth.counter,
        },
        false,
        {
          Algorithm: help(
            'algorithm',
            r.algorithm === undefined ? undefined : 'This credential uses ' + label(r.algorithm) + '.',
          ),
          Attachment: help('attachment'),
          'User present': help(
            'up',
            flags.UP ? 'This response reports a user gesture.' : 'The UP flag is clear in this response.',
          ),
          'User verified': help(
            'uv',
            (op.imported ? 'Imported response · ' : 'Requested ' + req.uv + ' · ') +
              (flags.UV
                ? 'UV is set. The method is not disclosed.'
                : 'UV is clear. No verification was reported.'),
          ),
          Discoverable: help('discoverable'),
          'Backup eligible': help('backup'),
          Counter: help('counter', 'This response reports ' + r.auth.counter + '.'),
        },
      ),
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
  if (r && playgroundActions) {
    const checks = verification(r)
    const checkList = details('Verification checks', checks)
    checkList.className = 'checks-panel'
    checkList.open = !success || r.checks.some((c) => c.status === 'Warning')
    box.append(checkList)
  }
  return box
}
function anchor(certs: Bytes[]) {
  const root = el('textarea')
  root.rows = 5
  root.spellcheck = false
  root.maxLength = 32768
  const result = el('div')
  const run = button(
    'Check path',
    async () => {
      result.replaceChildren()
      const value = root.value
      try {
        const { checkAnchor } = await import('./certificates.ts')
        const fingerprint = await checkAnchor(certs, value)
        if (root.value === value)
          result.replaceChildren(facts({ 'Matched anchor · SHA-256 (Base64URL)': fingerprint }))
      } catch (e) {
        if (root.value === value) result.replaceChildren(errorBox(String(e)))
      }
    },
    'minor',
  )
  root.oninput = () => result.replaceChildren()
  return details(
    'Check a local trust anchor',
    note(
      'Checks the presented path against one independent PEM certificate. No revocation, certification or device trust decision. The original verdict stays unchanged.',
    ),
    field('Anchor certificate', root),
    actions(run),
    result,
  )
}

export function exportPanel(op: Operation) {
  if (op.imported) return
  const { req, res, report: r } = op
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
          emulator: op.emulator,
          ctap: op.packets,
          ctapTruncated: op.truncated,
          request: req.raw,
          mediation: req.mediation,
          response: res ? rawResponse(res) : null,
          checks: r?.checks,
          result: r?.result,
          error: op.error,
        })
        box.close()
      }
    },
    'minor',
    'download',
  )
  const box = dialog(
    'Export operation',
    el(
      'div',
      '',
      el('h3', '', 'For troubleshooting'),
      note('Browser information and session outcomes. Omits identifiers, raw messages and PRF results.'),
      link('Redacted report', '#compatibility', 'minor'),
    ),
    el(
      'div',
      '',
      el('h3', '', 'Private JSON'),
      note('Includes identifiers and raw messages for the selected operation. Keep this file private.'),
      exportFull,
    ),
    el('div', 'stack', el('h3', '', 'Reproduce this request'), scenario(req)),
  )
}

export function overview(op: Operation) {
  const section = summary(op)
  const report = op.report
  if (!op.imported) section.prepend(el('h3', '', 'Operation details'))
  if (!report) return section
  const first = report.checks.find(
    (c) => c.status === 'Failed' || c.status === 'Unsupported' || c.status === 'Warning',
  )
  if (first) {
    const tone = first.status === 'Failed' ? 'error' : 'warning'
    section.prepend(checkNotice(first.name + ' · ' + (first.detail || first.status), tone))
  }
  const checks = el('div', 'stack', el('h3', '', 'Verification checks'), verification(report))
  return el('div', 'split', section, checks)
}

export function messages(op: Operation) {
  const { res, report: r } = op
  const create = op.req.kind === 'create'
  const request = el('div', 'stack')
  if (!op.imported) {
    const { req } = op
    request.append(
      el('h3', '', 'Request', help(create ? 'register' : 'signIn')),
      facts(
        {
          Method: create ? 'navigator.credentials.create()' : 'navigator.credentials.get()',
          'RP ID': req.rp,
          Challenge: req.challenge,
          'User verification': req.uv,
          ...(create
            ? { Algorithms: req.offered.map(label).join(', '), Attestation: req.raw.attestation ?? 'none' }
            : {
                Mediation: req.mediation,
                'Allowed credentials': req.ids.length || 'Any matching passkey',
              }),
          Timeout: req.timeout + ' ms',
        },
        false,
        {
          'RP ID': help('rp'),
          Challenge: help('challenge'),
          'User verification': help('uv'),
          Algorithms: help('algorithm'),
          Attestation: help('attestation'),
        },
      ),
      scenario(req),
    )
  }
  if (!res) return request
  const a = r?.auth
  const response = el(
    'div',
    'stack',
    el('h3', '', 'Response', help('client')),
    facts(
      {
        'Credential ID': res.id,
        Origin: r?.client?.origin,
        Challenge: r?.client?.challenge,
        ...(res.userHandle
          ? { 'User handle': b64(res.userHandle) }
          : !create
            ? { 'User handle': 'Not returned' }
            : {}),
        ...(a?.attested ? { 'Returned algorithm': label(a.attested.alg) } : {}),
      },
      true,
      { 'Credential ID': help('credential'), Origin: help('origin'), Challenge: help('challenge') },
    ),
  )
  if (a)
    response.append(
      el('h3', '', 'Authenticator data', help('auth')),
      facts(
        {
          'RP ID hash': hex(a.rpHash),
          ...Object.fromEntries(
            Object.entries(names).map(([k, name]) => [k + ' · ' + name, a.flags[k as keyof typeof names]]),
          ),
          Counter: a.counter,
        },
        true,
      ),
    )
  if (op.imported) return response
  return el('div', 'split', request, response)
}

export function cryptography(op: Operation) {
  const { res, report: r } = op
  const a = r?.auth?.attested
  const pane = el('div', 'stack')
  if (r?.algorithm !== undefined)
    pane.append(facts({ Algorithm: label(r.algorithm) }, false, { Algorithm: help('algorithm') }))
  if (a)
    pane.append(
      facts({ AAGUID: a.aaguid }, true, { AAGUID: help('aaguid') }),
      explorer(a.aaguid),
      el('h3', '', 'COSE public key', help('cose')),
      recordView(a.key),
    )
  if (r?.att) {
    pane.append(
      el('h3', '', 'Attestation statement · ' + r.att.fmt, help('attestation')),
      note('Signature and certificate checks appear in Overview. Manufacturer trust is not established.'),
      recordView(r.att.statement),
      el('h3', '', 'CBOR diagnostic', help('encoding')),
      code(diagnostic(r.att.statement)),
    )
    if (r.att.certs.length) {
      pane.append(anchor(r.att.certs))
      r.att.certs.forEach((v, i) => {
        pane.append(el('h3', '', 'X.509 certificate ' + (i + 1)), recordView(r.certificates?.[i] ?? b64(v)))
      })
    }
  } else if (res?.attestationObject)
    pane.append(note('Attestation could not be decoded. See Raw for the original bytes.'))
  if (res?.signature)
    pane.append(
      el('h3', '', 'Signature', help('signIn')),
      note(
        op.imported
          ? 'No matching local request was checked. This signature is unverified.'
          : 'The signature covers the authenticator data followed by the SHA-256 hash of clientDataJSON. See Overview for the verification result.',
      ),
      code(b64(res.signature)),
    )
  return pane
}
