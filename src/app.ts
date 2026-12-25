// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { compatibility } from './compat.ts'
import { requested } from './device.ts'
import { importPanel } from './response.ts'
import { historyView } from './history.ts'
import { closePicker } from './picker.ts'
import { playground, savedKeys } from './playground.ts'
import { type Operation, cancel } from './session.ts'
import { stage } from './stage.ts'
import { actions, button, el, errorBox, headline, note, notice } from './ui.ts'
import type { Saved } from './storage.ts'

const main = document.querySelector('main') as HTMLElement
const nav = document.getElementById('navigation') as HTMLElement
const menu = document.querySelector('.menu') as HTMLButtonElement
const session: Operation[] = []
let chosen = 0
let guided = false
let workspace: ReturnType<typeof playground>
let board: ReturnType<typeof stage>
let page = 'playground'

function toggle(open: boolean) {
  menu.setAttribute('aria-expanded', String(open))
  menu.querySelector('path')?.setAttribute('d', open ? 'M5 5l14 14M5 19 19 5' : 'M3 8h18M3 16h18')
  if (open) nav.querySelector('a')?.focus()
}
document.querySelector('.skip')?.addEventListener('click', (e) => {
  e.preventDefault()
  main.focus()
  main.scrollIntoView()
})
menu.hidden = false
menu.onclick = () => toggle(menu.getAttribute('aria-expanded') !== 'true')
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    toggle(false)
    menu.focus()
  }
})
document.addEventListener('click', (e) => {
  if (!menu.contains(e.target as Node)) toggle(false)
})
document.addEventListener('focusin', (e) => {
  if (!nav.contains(e.target as Node) && !menu.contains(e.target as Node)) toggle(false)
})
function go(route: string) {
  if (location.hash === '#' + route) render()
  else location.hash = route
}
function showInspector(op: Operation, learn = false) {
  guided = learn
  chosen = session.indexOf(op)
  go('inspector')
}
function record(op: Operation | null) {
  chosen = 0
  if (op) {
    for (const old of session) delete old.secret
    session.unshift(op)
    if (session.length > 12) session.pop()
  } else {
    session.length = 0
  }
  if (page === 'inspector') render()
}
function render() {
  board.leave()
  main.replaceChildren()
  const name = page[0].toUpperCase() + page.slice(1)
  document.title = (page === 'playground' ? '' : name + ' · ') + 'WebAuthn Playground · RS-Key'
  for (const a of nav.querySelectorAll('a')) {
    if (a.hash === '#' + page) a.setAttribute('aria-current', 'page')
    else a.removeAttribute('aria-current')
  }
  if (page === 'playground') {
    main.append(board.layout)
    board.arrive()
    return
  }
  const section = el('section', 'wrap tool')
  const heading = el('div', '', headline('WebAuthn Playground'), el('h1', '', name))
  const title = el('div', 'title', heading)
  section.append(title)
  main.append(section)
  if (page === 'inspector') {
    const toolbar = actions(button('Import', () => importPanel(record), 'minor', 'upload'))
    title.classList.add('inspector-heading')
    title.append(toolbar)
    section.append(
      historyView(
        session,
        chosen,
        (index) => {
          chosen = index
        },
        toolbar,
        guided,
      ),
    )
    guided = false
  } else {
    const report = el('div', 'split', note('Checking this browser…'))
    section.append(report)
    compatibility(report, session).catch((e) => {
      report.replaceChildren(errorBox(String(e)))
    })
  }
  board.arrive(title)
}
function navigate() {
  cancel()
  closePicker()
  toggle(false)
  const route = location.hash.slice(1)
  page = route === 'inspector' || route === 'compatibility' ? route : 'playground'
  if (page === 'playground' && route && route !== page) history.replaceState(null, '', '#playground')
  render()
  window.scrollTo(0, 0)
  if (page === 'playground') workspace.reveal(route)
}
async function start() {
  let records: Saved[] = []
  try {
    records = await savedKeys()
  } catch (e) {
    notice('Allow browser storage to use the playground. ' + String(e))
  }
  if (!globalThis.isSecureContext || !globalThis.PublicKeyCredential)
    notice('WebAuthn requires a secure context and a compatible browser. Use HTTPS or localhost.')
  else if (/^[\d.]+$/.test(location.hostname))
    notice(
      'For local WebAuthn, open http://localhost:' + location.port + '/ instead of the numeric IP address.',
    )
  workspace = playground(records, record, showInspector)
  board = stage(workspace.container, requested(location.search), () => go('playground'))
  window.addEventListener('hashchange', navigate)
  navigate()
}
start().catch((e) => notice(String(e)))
