// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { help } from './help.ts'
import { check, object } from './bytes.ts'
import { button, details, el, errorBox, facts, field, input } from './ui.ts'

// WebAuthn §5.11. Use the minimum client budget and include private suffixes.
export async function related(caller: string, source: string) {
  check(source.length <= 65536, 'File exceeds 64 KiB')
  const data: unknown = JSON.parse(source)
  check(
    object(data) && Array.isArray(data.origins) && data.origins.every((x) => typeof x === 'string'),
    'Expected an origins array of strings',
  )
  const origin = new URL(caller)
  check(
    origin.protocol === 'https:' && origin.origin === caller,
    'Supply a serialized HTTPS origin without a trailing slash',
  )
  const { getDomain } = await import('tldts')
  const seen = new Set<string>()
  let skipped = 0
  for (const item of data.origins) {
    let url: URL
    try {
      url = new URL(item)
    } catch {
      skipped++
      continue
    }
    const label = getDomain(url.hostname, { allowPrivateDomains: true })?.split('.')[0]
    if (url.origin === 'null' || !label || (!seen.has(label) && seen.size >= 5)) {
      skipped++
      continue
    }
    seen.add(label)
    if (origin.origin === url.origin) return { match: true, labels: seen.size, skipped }
  }
  return { match: false, labels: seen.size, skipped }
}

export function origins() {
  const caller = input(
    'Caller origin',
    location.protocol === 'https:' ? location.origin : 'https://login.example.com',
  )
  const source = el('textarea')
  source.maxLength = 65536
  source.rows = 5
  source.spellcheck = false
  source.value = JSON.stringify({ origins: [caller.value] }, null, 2)
  const result = el('div')
  const run = button(
    'Check origin',
    async () => {
      try {
        const { match, labels, skipped } = await related(caller.value, source.value)
        result.replaceChildren(
          facts({
            'Origin matched': match,
            'Distinct labels examined': labels,
            'Skipped entries': skipped,
          }),
        )
      } catch (e) {
        result.replaceChildren(errorBox(String(e)))
      }
    },
    'minor',
  )
  caller.oninput = source.oninput = () => result.replaceChildren()
  return details(
    'Related Origins',
    el(
      'p',
      'muted',
      'Paste the RP’s /.well-known/webauthn document. This offline simulation uses a five-label limit. Browser policy and server delivery may differ. Requests here still use the current hostname.',
      help('related'),
    ),
    field('Caller origin', caller),
    field('Related origins JSON', source),
    run,
    result,
  )
}
