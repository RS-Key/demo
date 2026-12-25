// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { bytes, check } from './bytes.ts'
import { label } from './algorithms.ts'
import { decodeMap } from './protocol.ts'
import { type Saved, archive, insert, remove, validateArchive } from './storage.ts'
import { actions, button, details, el, errorBox, facts, note, recordView, save, shorten } from './ui.ts'
export function vault(
  records: Saved[],
  authenticate: (id: string) => void,
  reload: (clear: boolean) => Promise<void>,
) {
  const page = el('div', 'stack')
  const notice = el('div')
  const file = el('input')
  file.type = 'file'
  file.accept = 'application/json,.json'
  file.hidden = true
  file.onchange = async () => {
    try {
      const f = file.files?.[0]
      if (!f) return
      check(f.size <= 4 * 1024 * 1024, 'Choose a JSON file under 4 MiB.')
      const list = await validateArchive(JSON.parse(await f.text()), location.hostname)
      if (
        !confirm('Import ' + list.length + ' public credential record(s)? Only import your own test files.')
      )
        return
      await insert(list)
      await reload(false)
    } catch (e) {
      notice.replaceChildren(
        errorBox(
          e instanceof DOMException && e.name === 'ConstraintError'
            ? 'Duplicate credential. Nothing was imported.'
            : String(e),
        ),
      )
    } finally {
      file.value = ''
    }
  }
  const erase = async (id?: string) => {
    const label = id
      ? 'Remove this local public key?'
      : 'Clear saved credentials, used challenges, session data and the emulated key?'
    if (!confirm(label + ' Passkeys on security keys and in password managers remain intact.')) return
    try {
      await remove(id)
      if (!id) await (await import('./emulator.ts')).erase()
      await reload(!id)
    } catch (e) {
      notice.replaceChildren(errorBox(String(e)))
    }
  }
  const exportAll = button('Export all', () => save('credentials', archive(records)), 'minor', 'download')
  exportAll.disabled = !records.length
  page.append(
    note(
      'Only public credential records are stored here. Deleting a record leaves the passkey on your authenticator or in your password manager. Exports contain account identifiers.',
    ),
    file,
    actions(
      button('Import JSON', () => file.click(), 'button', 'upload'),
      exportAll,
      button('Clear local data', () => erase(), 'danger'),
    ),
    notice,
  )
  if (!records.length)
    page.append(
      el(
        'div',
        'empty',
        el('h2', '', 'No saved credentials'),
        note('Register a passkey here or import a public credential file from this RP.'),
      ),
    )
  for (const r of records) {
    const info = details(
      'Credential details',
      facts(
        {
          Username: r.username,
          'Credential ID': r.id,
          'User ID': r.userId,
          'RP ID': r.rpId,
          'COSE key (Base64URL)': r.cose,
          Algorithm: label(r.alg),
          AAGUID: r.aaguid,
          'Attestation format': r.format,
          Attachment: r.attachment,
          Transports: r.transports.join(', ') || 'Not reported',
          Created: r.created,
          'Last authentication': r.lastUsed ?? 'Never',
          'Signature counter': r.counter,
          Discoverable: r.discoverable,
          'Backup eligible': r.be,
          'Backed up': r.bs,
        },
        true,
      ),
      details('Decoded public key', recordView(decodeMap(bytes(r.cose)))),
    )
    const line = el(
      'div',
      'between',
      el('div', '', el('h2', '', r.username), el('p', 'mono muted', shorten(r.id) + ' · ' + label(r.alg))),
      actions(
        button('Use for sign-in', () => authenticate(r.id), 'button'),
        button('Export', () => save('credential', archive([r])), 'minor'),
        button('Remove', () => erase(r.id), 'danger'),
      ),
    )
    page.append(el('section', 'record stack', line, info))
  }
  return page
}
