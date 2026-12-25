// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { type Bytes, b64, hex, json } from './bytes.ts'
import { decodeMap, type Value, type Segment, diagnostic } from './protocol.ts'
import { picker } from './picker.ts'
import { type Operation, rawResponse } from './session.ts'
import { packetName, type Packet } from './trace.ts'
import { code, copy, details, el, note, radio, radioGroup, recordView } from './ui.ts'
import { help } from './help.ts'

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
  draw()
  return el('div', 'stack', toolbar, view, segments?.length ? parts : null)
}

export function rawData(op: Operation, formats: Map<string, string>) {
  const { req, res, report } = op
  const fields = new Map<string, () => HTMLElement>()
  if (!op.imported) fields.set('Raw request', () => recordView(req.raw))
  function add(name: string, raw?: Bytes, decoded?: unknown, cbor?: Value, segments?: Segment[]) {
    if (raw)
      fields.set(name, () =>
        el(
          'div',
          'stack',
          el('small', 'mono', name + ' · ' + raw.length + ' bytes'),
          binaryView(formats, name, raw, decoded, cbor, segments),
        ),
      )
  }
  if (res) {
    fields.set('Raw response', () => recordView(rawResponse(res)))
    add('clientDataJSON', res.clientDataJSON, report?.client)
    const a = report?.auth
    add(
      'Authenticator data',
      a?.raw ?? res.authenticatorData,
      a && {
        rpIdHash: b64(a.rpHash),
        flags: a.flags,
        signCount: a.counter,
        attestedCredentialData: a.attested,
        extensions: a.extensions,
      },
      undefined,
      a?.segments,
    )
    add('Credential ID', res.rawId)
    add('COSE public key', a?.attested?.cose, a?.attested?.key, a?.attested?.key)
    add('Attestation object', res.attestationObject, report?.att?.map, report?.att?.map)
    report?.att?.certs.forEach((v, i) => {
      add('X.509 certificate ' + (i + 1), v, report?.certificates?.[i])
    })
    add('Signature', res.signature)
    add('User handle', res.userHandle ?? undefined)
  }
  const names = [...fields.keys()]
  const selected = formats.get('Data field')
  const pick = picker(
    'Data field',
    names,
    selected && fields.has(selected) ? selected : names[0],
    help('encoding'),
  )
  const data = el('div')
  const draw = () => {
    const view = fields.get(pick.value)
    if (view) data.replaceChildren(view())
  }
  pick.onchange = () => {
    formats.set('Data field', pick.value)
    draw()
  }
  draw()
  return el('div', 'stack', pick.node, data)
}

function packetData(p: Packet, name: string, formats: Map<string, string>) {
  if (!p.bytes) return note('Sensitive payload hidden · ' + p.length + ' bytes')
  let fields: Value | undefined
  if (p.bytes.length > 1) {
    try {
      fields = decodeMap(p.bytes.slice(1))
    } catch {
      return el('div', 'stack', note('CBOR unavailable.'), binaryView(formats, name, p.bytes))
    }
  }
  return binaryView(formats, name, p.bytes, fields, fields)
}

export function packetView(p: Packet, i: number, formats: Map<string, string>) {
  const name = i + 1 + ' · ' + p.at.toFixed(1) + ' ms · ' + packetName(p)
  if (!p.bytes) return note(name + ' · ' + p.length + ' bytes hidden')
  const holder = el('div')
  const section = details(name + ' · ' + p.length + ' bytes', holder)
  section.ontoggle = () => {
    if (section.open && !holder.childElementCount) holder.append(packetData(p, name, formats))
  }
  return section
}

export function exchange(op: Operation, formats: Map<string, string>) {
  const packets = op.packets ?? []
  const list = radioGroup('CTAP messages', 'messages')
  const selected = el('div', 'stack')
  packets.forEach((p, i) => {
    const name = packetName(p)
    const show = () => {
      selected.replaceChildren(el('h3', 'mono', name), packetData(p, name, formats))
    }
    const row = radio(
      'packet',
      String(i),
      i === 0,
      show,
      el('span', 'mono', name),
      el('small', 'mono', p.at.toFixed(1) + ' ms'),
      el('small', '', (p.bytes ? '' : 'Hidden · ') + p.length + ' B'),
    )
    list.append(row)
    if (!i) show()
  })
  return el(
    'div',
    'stack',
    el('h3', '', 'CTAP exchange · ' + packets.length, help('ctap')),
    note(
      'RS-Key ' +
        op.emulator +
        ' · Time from the first request in the emulator. Select a message to inspect it.',
    ),
    op.truncated && note('Only the first ' + packets.length + ' messages are retained.'),
    list,
    selected,
  )
}
