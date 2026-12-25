// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { help } from './help.ts'
import { emulator } from './device.ts'
import { check } from './bytes.ts'
import { all, type Saved } from './storage.ts'
import type { Operation } from './session.ts'
import { actions, button, details, el, errorBox, facts, field, input, note, shorten } from './ui.ts'

const methods = [
  'signalUnknownCredential',
  'signalAllAcceptedCredentials',
  'signalCurrentUserDetails',
] as const
type Method = (typeof methods)[number]
type Signals = Partial<Record<Method, (options: Record<string, unknown>) => Promise<void>>>

export function signals(operations: Operation[]) {
  const api = globalThis.PublicKeyCredential as Signals | undefined
  const support = facts(Object.fromEntries(methods.map((m) => [m, typeof api?.[m] === 'function'])))
  const panel = details(
    'WebAuthn Signal API',
    support,
    el(
      'p',
      'muted',
      'Only available after a verified browser sign-in this session. Signals may affect synced passkeys. The emulator does not receive them.',
      help('signals'),
    ),
  )
  const body = panel.lastElementChild as HTMLElement
  const verified = new Map<string, Saved>()
  for (const op of operations) {
    const r = op.report?.record
    if (
      !op.imported &&
      !op.error &&
      !op.emulator &&
      op.report?.result === 'Verified' &&
      r &&
      r.rpId === location.hostname &&
      !verified.has(r.id)
    )
      verified.set(r.id, r)
  }
  if (!verified.size) return panel
  const selected = el('select')
  for (const [id, user] of verified) {
    const opt = el('option', '', user.username + ' · ' + shorten(id))
    opt.value = id
    selected.append(opt)
  }
  const name = input('New account name')
  const display = input('New display name')
  const status = el('div')
  const controls = el('fieldset', 'stack')
  selected.onchange = () => {
    name.value = display.value = verified.get(selected.value)?.username ?? ''
    status.replaceChildren()
  }
  name.value = display.value = verified.get(selected.value)?.username ?? ''
  const buttons = actions()
  for (const method of methods) {
    const send = button(
      method,
      async () => {
        controls.disabled = true
        status.replaceChildren()
        try {
          const rpId = location.hostname
          const records = (await all()).filter((r) => r.rpId === rpId)
          const target = records.find((r) => r.id === selected.value)
          const signed = verified.get(selected.value)
          check(
            target && signed && target.userId === signed.userId && target.cose === signed.cose,
            'Credential removed or changed. Sign in again.',
          )
          const { id: credentialId, userId } = target
          const allAcceptedCredentialIds = records.filter((r) => r.userId === userId).map((r) => r.id)
          const current = method === 'signalCurrentUserDetails'
          const unknown = method === 'signalUnknownCredential'
          check(!current || (name.value.trim() && display.value.trim()), 'Enter both names')
          const options = unknown
            ? { rpId, credentialId }
            : current
              ? { rpId, userId, name: name.value, displayName: display.value }
              : { rpId, userId, allAcceptedCredentialIds }
          const warning = current
            ? 'Update the names on synced passkeys?'
            : unknown
              ? 'Hide or permanently remove this passkey on synced devices?'
              : 'Only ' +
                allAcceptedCredentialIds.length +
                ' locally saved passkey(s) are listed. Other passkeys for this user may be permanently removed. Is this list complete?'
          check(
            !emulator.active && window.top === window.self,
            'Use the browser directly with the emulator closed',
          )
          const signal = api?.[method]
          check(signal, 'Signal unavailable')
          if (!controls.isConnected || !confirm(warning + '\n' + JSON.stringify(options, null, 2))) return
          await signal.call(api, options)
          status.replaceChildren(
            note('Signal sent. The browser does not disclose what changed. Local records are unchanged.'),
          )
        } catch (e) {
          status.replaceChildren(errorBox(String(e)))
        } finally {
          controls.disabled = false
        }
      },
      'minor',
    )
    send.disabled = typeof api?.[method] !== 'function'
    buttons.append(send)
  }
  controls.append(
    field('Verified test credential', selected),
    field('New account name', name),
    field('New display name', display),
    note(
      'Use disposable credentials only. Unknown and omitted credentials can be deleted permanently. Review the confirmation before sending.',
    ),
    buttons,
    status,
  )
  body.append(controls)
  return panel
}
