// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { compare } from './compare.ts'
import {
  cryptography,
  exportPanel,
  extensions,
  messages,
  outcome,
  overview,
  resultTitle,
} from './inspector.ts'
import { exchange, rawData } from './inspector-data.ts'
import { learn, type Section } from './learn.ts'
import { closePicker } from './picker.ts'
import type { Operation } from './session.ts'
import { actions, button, el, icon, link, note, radio, radioGroup } from './ui.ts'

export function historyView(
  session: Operation[],
  chosen: number,
  choose: (index: number) => void,
  toolbar: HTMLElement,
  guided: boolean,
) {
  if (!session.length)
    return el(
      'div',
      'empty stack',
      el('h2', '', 'No operations yet'),
      note(
        'Create a passkey or sign in, then use Learn to walk through the result. You can also import a WebAuthn response to inspect it here.',
      ),
      actions(link('Open Playground', '#playground', 'button primary')),
      note('Session history clears on reload.'),
    )
  let current = chosen
  const exportButton = button('Export', () => exportPanel(session[current]), 'minor', 'download')
  if (session.length > 1)
    toolbar.append(button('Compare', () => compare(session, current), 'minor', 'compare'))
  toolbar.append(exportButton)
  const heading = el('h2', 'between', 'Session history', el('span', 'mono', String(session.length)))
  const list = radioGroup('Session history', 'events')
  const history = el('div', 'history', heading, list)
  const panel = el('div', 'operation')
  const formats = new Map<string, string>()
  let selected: Section = guided ? 'learn' : 'overview'
  function show(index: number) {
    closePicker()
    current = index
    const op = session[index]
    const { req, res, report } = op
    exportButton.hidden = !!op.imported
    const tabs = el('div', 'inspect-tabs')
    tabs.setAttribute('role', 'tablist')
    tabs.setAttribute('aria-label', 'Operation details')
    const view = el('div', 'inspect-view')
    view.id = 'operation-view'
    view.tabIndex = 0
    view.setAttribute('role', 'tabpanel')
    const sections = new Map<Section, { control: HTMLButtonElement; draw: () => HTMLElement }>()
    function select(key: Section, focus = true) {
      const item = sections.get(key)
      if (!item) return
      closePicker()
      selected = key
      for (const [k, { control }] of sections) {
        control.setAttribute('aria-selected', String(k === key))
        control.tabIndex = k === key ? 0 : -1
      }
      view.setAttribute('aria-labelledby', item.control.id)
      view.replaceChildren(item.draw())
      if (focus) item.control.focus()
    }
    function add(key: Section, name: string, draw: () => HTMLElement) {
      const control = button(
        name,
        () => {
          if (selected !== key) select(key)
        },
        'inspect-tab',
        key === 'learn' ? 'book' : undefined,
      )
      control.id = 'operation-' + key
      control.setAttribute('role', 'tab')
      control.setAttribute('aria-controls', view.id)
      sections.set(key, { control, draw })
      tabs.append(control)
    }
    add('overview', 'Overview', () => overview(op))
    add('messages', op.imported ? 'Response' : res ? 'Request & response' : 'Request', () => messages(op))
    if (res?.signature || res?.attestationObject) add('crypto', 'Cryptography', () => cryptography(op))
    if (
      Object.keys(req.raw.extensions ?? {}).length ||
      Object.keys(res?.extensions ?? {}).length ||
      report?.auth?.extensions?.size
    )
      add('extensions', 'Extensions', () => extensions(op))
    if (op.packets?.length) add('ctap', 'CTAP', () => exchange(op, formats))
    add('raw', 'Raw', () => rawData(op, formats))
    let guide: HTMLElement | undefined
    add(
      'learn',
      'Learn',
      () =>
        (guide ??= learn(op, (key) => {
          if (key === 'raw') formats.set('Data field', 'Raw request')
          select(key)
        })),
    )
    tabs.onkeydown = (event) => {
      const keys = [...sections.keys()]
      const index = keys.indexOf(selected)
      const target = new Map([
        ['ArrowLeft', index - 1],
        ['ArrowRight', index + 1],
        ['Home', 0],
        ['End', keys.length - 1],
      ]).get(event.key)
      if (target === undefined) return
      event.preventDefault()
      select(keys[(target + keys.length) % keys.length])
    }
    panel.replaceChildren(
      el('div', 'between', resultTitle(op), el('span', 'mono muted', 'webauthn.' + req.kind)),
      tabs,
      view,
    )
    select(sections.has(selected) ? selected : 'overview', false)
  }
  const dates = session.map((op) => new Date(op.time))
  const seconds = new Set(dates.map((date) => Math.floor(date.getTime() / 1000)))
  const clock = new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    fractionalSecondDigits: seconds.size < dates.length ? 3 : undefined,
  })
  session.forEach((op, index) => {
    const auth = op.req.kind === 'get'
    const time = el('time', 'mono', clock.format(dates[index]))
    time.dateTime = op.time
    const { status, tone } = outcome(op)
    const item = radio(
      'operation',
      String(index),
      index === chosen,
      () => {
        choose(index)
        show(index)
      },
      icon(auth ? 'key' : 'finger'),
      el('span', 'event-kind', auth ? 'Authentication' : 'Registration'),
      el('span', 'event-result ' + tone, status),
      time,
    )
    list.append(item)
  })
  show(chosen)
  if (chosen)
    requestAnimationFrame(() => list.querySelector('input:checked')?.scrollIntoView({ block: 'nearest' }))
  return el('div', 'inspector', history, panel)
}
