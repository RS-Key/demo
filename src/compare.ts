// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import type { Operation } from './session.ts'
import { label } from './algorithms.ts'
import { dialog, el } from './ui.ts'
import { picker } from './picker.ts'
import { packetName } from './trace.ts'

function fields(op: Operation) {
  const { req, report: r } = op
  const auth = r?.auth
  const entries = new Map<string, string>()
  function add(name: string, v: unknown) {
    if (v != null) entries.set(name, String(v))
  }
  add('Ceremony', req.kind)
  add('Source', op.imported ? 'Imported' : (op.emulator ?? 'Browser'))
  add('Outcome', op.error?.name ?? r?.result)
  add('Offered', req.offered.map(label).join(', ') || undefined)
  add('Algorithm', r?.algorithm && label(r.algorithm))
  add('Attestation', r?.att?.fmt)
  add('AAGUID', auth?.attested?.aaguid ?? r?.record?.aaguid)
  add('Attachment', op.res?.attachment)
  add('UV policy', req.uv)
  add('Counter', auth?.counter)
  for (const [k, v] of Object.entries(auth?.flags ?? {})) add(k, v)
  add(
    'Requested extensions',
    Object.keys(req.raw.extensions ?? {})
      .sort()
      .join(', ') || undefined,
  )
  add(
    'Client extensions',
    Object.keys(op.res?.extensions ?? {})
      .sort()
      .join(', ') || undefined,
  )
  add('Device extensions', [...(auth?.extensions?.keys() ?? [])].sort().join(', ') || undefined)
  add('Signature bytes', op.res?.signature?.length)
  add(
    'CTAP replies',
    op.packets
      ?.filter((p) => p.status !== undefined)
      .map(packetName)
      .join(', '),
  )
  for (const check of r?.checks ?? []) add(check.name, check.status)
  return entries
}

export function compare(ops: Operation[], index: number) {
  const options: [string, string][] = []
  const output = el('div')
  const current = fields(ops[index])
  ops.forEach((op, i) => {
    if (i === index) return
    options.push([
      String(i),
      '#' +
        (i + 1) +
        ' · ' +
        op.req.kind +
        ' · ' +
        new Date(op.time).toLocaleTimeString() +
        ' · ' +
        (op.error?.name ?? op.report?.result),
    ])
  })
  const pick = picker('Compare with', options, options[0][0])
  const draw = () => {
    const other = fields(ops[Number(pick.value)])
    const table = el(
      'table',
      'comparison',
      el(
        'thead',
        '',
        el(
          'tr',
          '',
          el('th', '', 'Field'),
          el('th', '', 'Selected #' + (index + 1)),
          el('th', '', '#' + (Number(pick.value) + 1)),
        ),
      ),
    )
    const body = el('tbody')
    for (const k of new Set([...current.keys(), ...other.keys()])) {
      const a = current.get(k),
        b = other.get(k)
      body.append(
        el(
          'tr',
          a === b ? '' : 'changed',
          el('th', '', k + (a === b ? '' : ' ≠')),
          el('td', '', a ?? '—'),
          el('td', '', b ?? '—'),
        ),
      )
    }
    table.append(body)
    output.replaceChildren(table)
  }
  pick.onchange = draw
  draw()
  dialog('Compare operations', pick.node, output).classList.add('wide-sheet')
}
