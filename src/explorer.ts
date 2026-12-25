// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { catalog, serial } from './catalog.ts'
import { check } from './bytes.ts'
import { actions, button, copy, details, el, errorBox, external, facts, field, input, note } from './ui.ts'
import { filePicker } from './files.ts'
import { help } from './help.ts'
import type { verifyMDS } from './mds.ts'

const selfPublishedAaguid = '2479c7bf-6b30-5683-9ec8-0e8171a918b7'
const zero = '00000000-0000-0000-0000-000000000000'
let db: Awaited<ReturnType<typeof verifyMDS>> | undefined
let latest = serial

function fullMDS(refresh: () => void) {
  const upload = filePicker('MDS files', 3, 'or drop the BLOB and both CRLs here')
  const message = el('div')
  const run = button(
    'Verify metadata',
    async () => {
      upload.node.disabled = run.disabled = true
      message.replaceChildren(note('Checking certificates, revocation lists and signature…'))
      try {
        const files = upload.files
        check(
          files.length === 3 && files.every((f) => f.size <= 24 * 1024 * 1024),
          'Select the BLOB and both DER CRLs together (24 MiB each at most).',
        )
        const data = await Promise.all(files.map(async (f) => new Uint8Array(await f.arrayBuffer())))
        const jwt = data.find((b) => b[0] !== 0x30)
        check(jwt, 'Missing signed MDS file')
        await import('reflect-metadata')
        const { verifyMDS } = await import('./mds.ts')
        const next = await verifyMDS(
          new TextDecoder().decode(jwt),
          data.filter((b) => b !== jwt),
        )
        check(next.serial >= latest, 'Metadata older than the current snapshot')
        if (!run.isConnected) return
        latest = next.serial
        db = next
        message.replaceChildren(note('Signature and revocation lists checked.'))
        upload.clear()
        refresh()
      } catch (e) {
        message.replaceChildren(errorBox(String(e)))
      } finally {
        upload.node.disabled = run.disabled = false
      }
    },
    'button primary',
  )
  return details(
    'Open signed FIDO MDS',
    el(
      'p',
      'muted',
      'Verify the signed catalog locally with both revocation lists. Files stay in this tab. Limit 24 MiB each.',
      help('mds'),
    ),
    el(
      'div',
      'mds-links',
      external('FIDO terms', 'https://fidoalliance.org/metadata/metadata-legal-terms/'),
      external('MDS BLOB', 'https://mds.fidoalliance.org/'),
      external('Signer CRL', 'https://crl.globalsign.com/gsgccr46evtlsca2025.crl'),
      external('Issuer CRL', 'https://crl.globalsign.com/rootr46.crl'),
    ),
    upload.node,
    actions(run),
    message,
  )
}

export function explorer(initial = '') {
  const query = input('Model or AAGUID', initial, 'Try TOKEN2 or RS-Key', 'search')
  query.maxLength = 256
  const results = el('div', 'stack')
  const sourceInfo = el('div', 'stack')
  const count = el('p', 'muted')
  count.setAttribute('role', 'status')
  let limit = 10
  function draw() {
    if (db && Date.now() >= db.expires) db = undefined
    sourceInfo.replaceChildren(
      el(
        'p',
        'muted',
        'FIDO Convenience MDS #' +
          serial +
          ' · ' +
          catalog.size +
          ' IDs · RS-Key is self-published. A model match alone cannot establish trust.',
        help('aaguid'),
      ),
    )
    if (db)
      sourceInfo.append(
        note('Signed MDS #' + db.serial + ' · recheck by ' + new Date(db.expires).toISOString()),
        note(db.legal),
        actions(
          button(
            'Clear signed metadata',
            () => {
              db = undefined
              draw()
            },
            'minor',
          ),
        ),
      )
    const normalized = (s: string) => s.toLowerCase().replaceAll('-', '')
    const q = normalized(query.value.trim())
    const models = new Map(catalog)
    for (const [id, m] of db?.models ?? []) models.set(id, m.name)
    models.set(selfPublishedAaguid, 'RS-Key')
    const list = [...models]
      .filter(
        ([id, name]) =>
          normalized(id).includes(q) ||
          normalized(name).includes(q) ||
          normalized(catalog.get(id) ?? '').includes(q),
      )
      .sort((a, b) => a[1].localeCompare(b[1]))
    count.textContent =
      q === normalized(zero)
        ? 'All zeros. The model was withheld or is unknown.'
        : list.length === 1
          ? '1 matching model'
          : list.length + ' matching models'
    results.replaceChildren()
    for (const [id, name] of list.slice(0, limit)) {
      const full = db?.models.get(id)
      const item = el(
        'div',
        'model',
        el('h3', '', name),
        el(
          'div',
          'between',
          el('span', 'mono', id),
          copy(() => id, 'Copy ID'),
        ),
      )
      if (full)
        item.append(
          facts({
            'Status history': full.status,
            Protocols: full.protocols,
            Algorithms: full.algorithms,
            'Published roots': full.roots,
          }),
        )
      results.append(item)
    }
    if (limit < list.length)
      results.append(
        actions(
          button(
            'Show more',
            () => {
              limit += 10
              draw()
              results.children[limit - 11]?.scrollIntoView({ block: 'nearest' })
            },
            'minor',
          ),
        ),
      )
  }
  query.oninput = () => {
    limit = 10
    draw()
  }
  const panel = details(
    'AAGUID Explorer',
    field('Model or AAGUID', query),
    sourceInfo,
    fullMDS(draw),
    count,
    results,
  )
  panel.ontoggle = () => {
    if (panel.open) draw()
  }
  return panel
}
