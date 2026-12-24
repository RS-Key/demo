// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { inspect, outcome, summary } from './inspector.ts'
import type { Operation } from './session.ts'
import { actions, el, icon, link, note, radio, radioGroup } from './ui.ts'

export function historyView(session: Operation[], chosen: number, choose: (index: number) => void) {
  if (!session.length)
    return el(
      'div',
      'empty stack',
      el('h2', '', 'No operations yet'),
      note(
        'Run a registration or sign-in to inspect the request, response and verification checks. Session history clears on reload.',
      ),
      actions(link('Open Playground', '#playground', 'button primary')),
    )

  const heading = el('h2', 'between', 'Session history', el('span', 'mono', String(session.length)))
  const list = radioGroup('Session history', 'events')
  const history = el('div', 'history', heading, list)
  const panel = el('div', 'split operation')
  const expanded = new Set<string>()
  const formats = new Map<string, string>()
  function show(index: number) {
    const op = session[index]
    const overview = summary(op)
    const checks = overview.querySelector<HTMLDetailsElement>('details.checks-panel')
    if (checks && panel.querySelector('details.checks-panel[open]')) checks.open = true
    panel.replaceChildren(overview, inspect(op, expanded, formats))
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
