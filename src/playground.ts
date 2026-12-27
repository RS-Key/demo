// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { restore } from './scenario.ts'
import { packetName } from './trace.ts'
import { emulator } from './device.ts'
import { editor, host } from './editor.ts'
import { summary } from './inspector.ts'
import { packetView } from './inspector-data.ts'
import { closePicker } from './picker.ts'
import type { RequestInfo } from './request.ts'
import { type Operation, busy, cancel, ceremony } from './session.ts'
import { type Saved, all } from './storage.ts'
import { actions, button, details, el, headline, icon, notice } from './ui.ts'
import { vault } from './vault.ts'

export async function savedKeys() {
  return (await all()).filter((r) => r.rpId === host).sort((a, b) => b.created.localeCompare(a.created))
}

export function playground(
  initial: Saved[],
  record: (op: Operation | null) => void,
  inspect: (op: Operation, learn?: boolean) => void,
) {
  let records = initial
  const container = el('section', 'tool playground')
  const result = el('section', 'outcome')
  result.setAttribute('role', 'status')
  result.tabIndex = -1
  const credentials = details('Registered credentials')
  credentials.className = 'credentials'
  const count = el('span', 'mono')
  credentials.querySelector('summary')?.append(' ', count)
  const library = el('fieldset')
  credentials.lastElementChild?.append(library)
  const toggle = button(
    '',
    () => {
      expand(options.hidden)
      if (!options.hidden) editors.create.advanced.querySelector('h3')?.scrollIntoView({ block: 'nearest' })
    },
    'minor settings',
    'settings',
  )
  toggle.setAttribute('aria-label', 'Advanced settings')
  toggle.append(el('span', 'wide', 'Advanced settings'), el('span', 'narrow', 'Settings'))
  toggle.setAttribute('aria-controls', 'request-options')
  const header = el(
    'div',
    'title between',
    el('div', '', headline('WebAuthn & FIDO2'), el('h1', '', 'Playground')),
    toggle,
  )
  const privacy = el('p', 'privacy', icon('lock'), 'Test accounts only. Verification runs in this browser.')
  const controls = el('fieldset')
  const options = el('div', 'split play-options')
  options.id = 'request-options'
  const steps = el('div', 'split play-steps')
  controls.append(steps, result, options)
  container.append(header, controls, privacy, credentials)
  const makeEditors = () => ({
    create: editor('create', run, (main) => edited(true, main)),
    get: editor('get', run, (main) => edited(false, main)),
  })
  let editors: ReturnType<typeof makeEditors>
  function edited(register: boolean, mainField: boolean) {
    if (mainField) result.replaceChildren()
    emphasize(register)
  }
  function emphasize(register: boolean) {
    editors.create.run.classList.toggle('primary', register || editors.get.run.disabled)
    editors.get.run.classList.toggle('primary', !register && !editors.get.run.disabled)
  }
  function expand(open: boolean) {
    closePicker()
    options.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
    editors.create.setAdvanced(open)
    editors.get.setAdvanced(open)
    if (!open && editors.get.run.disabled) emphasize(true)
  }
  function use(id: string) {
    if (!editors.get.use(records, id)) return
    emphasize(false)
    result.replaceChildren()
    editors.get.run.focus()
    editors.get.run.scrollIntoView({ block: 'center' })
  }
  function update(selected?: string) {
    count.textContent = '(' + records.length + ')'
    editors.create.update(records)
    editors.get.update(records, selected)
    library.replaceChildren(
      vault(records, use, async (clear) => {
        records = await savedKeys()
        if (clear) {
          record(null)
          reset()
        } else {
          result.replaceChildren()
          update()
          emphasize(!records.length)
        }
      }),
    )
  }
  function reset() {
    closePicker()
    editors = makeEditors()
    steps.replaceChildren(editors.create.form, editors.get.form)
    options.replaceChildren(editors.create.advanced, editors.get.advanced)
    result.replaceChildren()
    expand(false)
    update()
    emphasize(true)
  }
  function restart() {
    reset()
    editors.create.username.focus()
  }
  function display(op: Operation) {
    const tools = actions(
      button('Open inspector', () => inspect(op), 'minor', 'braces'),
      button('Learn', () => inspect(op, true), 'minor', 'book'),
      button('Start over', restart, 'minor', 'restart'),
    )
    result.replaceChildren(summary(op, tools))
    const registered = !op.error && op.report?.result === 'Registered'
    const next = registered ? editors.get.run : result
    next.focus({ preventScroll: true })
    result.querySelector('h2')?.scrollIntoView({ block: 'nearest' })
  }
  async function run(req: RequestInfo) {
    if (busy() || controls.disabled) return false
    closePicker()
    notice('')
    result.replaceChildren()
    const wait = el(
      'div',
      'waiting',
      el(
        'span',
        '',
        emulator.active
          ? 'Approve the request on the RS-Key display.'
          : 'Follow the browser prompt to continue.',
      ),
      button('Cancel', cancel, 'minor'),
    )
    wait.setAttribute('role', 'status')
    const bar = el('div', 'pending', wait)
    const auto = editors.get.auto
    const conditional = req.kind === 'get' && req.mediation === 'conditional'
    if (conditional) bar.append(auto)
    // Outside the forms, the bar moves nothing. It is also the next stop for the keyboard.
    container.after(bar)
    controls.disabled = library.disabled = toggle.disabled = true
    let op: Operation
    try {
      const live = el('small', 'mono')
      const exchange = details('Live CTAP Inspector')
      const formats = new Map<string, string>()
      let count = 0
      op = await ceremony(req, (p) => {
        if (!live.isConnected) {
          wait.firstElementChild?.append(live)
          bar.append(exchange)
        }
        exchange.lastElementChild?.append(packetView(p, count++, formats))
        live.textContent = 'CTAP · ' + packetName(p)
      })
      record(op)
      try {
        records = await savedKeys()
        const saved = !op.error ? op.report?.record : undefined
        update(req.kind === 'create' ? saved?.id : undefined)
        if (saved) emphasize(false)
      } catch (e) {
        notice('Local storage unavailable. ' + String(e))
      }
    } finally {
      if (conditional) editors.get.run.before(auto)
      bar.remove()
      controls.disabled = library.disabled = toggle.disabled = false
    }
    if (container.isConnected) display(op)
    return !op.error && !!op.report?.record
  }
  function reveal(section: string) {
    if (section.startsWith('settings-')) {
      try {
        const req = restore(section, host)
        expand(true)
        editors[req.kind].load(req)
        notice('Shared settings loaded. Review the examples before submitting.', 'info')
      } catch {
        notice('Invalid settings link. Nothing was loaded.')
      }
    } else if (section === 'credentials') {
      credentials.open = true
      credentials.scrollIntoView({ block: 'start' })
    } else if (section === 'registration' || section === 'authentication') {
      expand(true)
      const editor = section === 'registration' ? editors.create : editors.get
      editor.advanced.scrollIntoView({ block: 'nearest' })
    }
  }
  reset()
  emphasize(!records.length)
  return { container, reveal }
}
