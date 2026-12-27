// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { type Dict, json } from './bytes.ts'
export type Child = Node | string | null | undefined | false
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...items: Child[]) {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  for (const x of items) if (x !== null && x !== false && x !== undefined) n.append(x)
  return n
}
export function icon(name: string) {
  const ns = 'http://www.w3.org/2000/svg',
    svg = document.createElementNS(ns, 'svg'),
    use = document.createElementNS(ns, 'use')
  svg.setAttribute('aria-hidden', 'true')
  use.setAttribute('href', '#' + name)
  svg.append(use)
  return svg
}
export function button(label: string, fn: () => void, cls = 'text', symbol?: string) {
  const b = el('button', cls, symbol ? icon(symbol) : null, label)
  b.type = 'button'
  b.onclick = fn
  return b
}
export function link(label: string, to: string, cls = 'text') {
  const a = el('a', cls, label)
  a.href = to
  return a
}
export function input(label: string, value = '', placeholder = '', type = 'text') {
  const x = el('input')
  x.type = type
  x.value = value
  x.placeholder = placeholder
  x.autocomplete = 'off'
  x.spellcheck = false
  x.setAttribute('aria-label', label)
  return x
}
export function radioGroup(name: string, cls: string) {
  const group = el('div', cls)
  group.setAttribute('role', 'radiogroup')
  group.setAttribute('aria-label', name)
  return group
}
export function radio(
  name: string,
  value: string,
  checked: boolean,
  change: () => void,
  ...label: Child[]
) {
  const control = el('input')
  control.type = 'radio'
  control.name = name
  control.value = value
  control.checked = checked
  control.onchange = change
  return el('label', 'radio', control, ...label)
}
export function field(name: string, x: HTMLElement, tip?: string) {
  return el('label', 'field', el('span', '', name), x, tip && el('small', '', tip))
}
export function tick(label: string, on = false) {
  const x = input(label, '', '', 'checkbox')
  x.checked = on
  return { input: x, node: el('label', 'tick', x, label) }
}
export function details(name: string, ...children: Child[]) {
  return el('details', '', el('summary', '', name), el('div', 'detail', ...children))
}
export const row = (...nodes: Child[]) => el('div', 'row', ...nodes)
export const actions = (...nodes: Child[]) => el('div', 'actions', ...nodes)
export const note = (s: string) => el('p', 'muted', s)
export const headline = (s: string) => el('div', 'eyebrow', icon('arcs'), s)
export const shorten = (s: string) => (s.length > 22 ? s.slice(0, 12) + '…' + s.slice(-6) : s)
type Tone = 'info' | 'warning' | 'error'
function feedback(box: HTMLElement, message: string, tone: Tone) {
  box.dataset.tone = tone
  box.textContent = message
  if (message) box.prepend(icon(tone === 'info' ? 'info' : 'state-' + tone))
  return box
}
export function notice(message: string, tone: Tone = 'error') {
  feedback(document.querySelector('#notice') as HTMLElement, message, tone)
}
export function checkNotice(message: string, tone: 'warning' | 'error') {
  return feedback(el('p', 'warn check-notice'), message, tone)
}
export function copy(value: () => string, name = 'Copy') {
  const b = button(
    name,
    async () => {
      try {
        await navigator.clipboard.writeText(value())
        b.textContent = 'Copied'
        setTimeout(() => {
          b.textContent = name
        }, 1400)
      } catch {
        notice('Clipboard unavailable. Select the text and copy it manually.', 'warning')
      }
    },
    'minor',
  )
  return b
}
export function save(name: string, body: unknown) {
  download('rskey-' + name + '.json', json(body), 'application/json')
}
export function download(filename: string, body: string, type: string) {
  const a = el('a')
  a.download = filename
  a.href = URL.createObjectURL(new Blob([body], { type }))
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
export function facts(values: Dict, canCopy = false, hints: Record<string, HTMLElement> = {}) {
  const dl = el('dl', 'facts')
  for (const [k, v] of Object.entries(values)) {
    const str =
      v == null
        ? 'Unknown'
        : typeof v === 'boolean'
          ? v
            ? 'Yes'
            : 'No'
          : typeof v === 'object'
            ? json(v)
            : String(v)
    dl.append(
      el(
        'div',
        '',
        el('dt', '', k, Object.hasOwn(hints, k) && hints[k]),
        el('dd', '', el('span', '', str), canCopy && copy(() => str)),
      ),
    )
  }
  return dl
}
export function code(value: string) {
  return el('pre', '', el('code', '', value))
}
export function recordView(value: unknown) {
  const str = json(value)
  return el('div', '', actions(copy(() => str, 'Copy JSON')), code(str))
}
export function errorBox(message: string, tone: 'warning' | 'error' = 'error') {
  const box = feedback(el('p', 'error'), message, tone)
  box.setAttribute('role', 'alert')
  return box
}

export function external(name: string, href: string) {
  const a = link(name, href, 'minor')
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  a.append(icon('out'))
  return a
}

export function dialog(title: string, ...content: Child[]) {
  const box = el('dialog', 'sheet')
  const close = button('', () => box.close(), 'dismiss', 'close')
  close.setAttribute('aria-label', 'Close')
  box.setAttribute('aria-label', title)
  box.append(el('div', 'stack', el('div', 'sheet-header', el('h2', '', title), close), ...content))
  box.onclose = () => box.remove()
  box.onclick = (event) => {
    if (event.target === box) box.close()
  }
  document.querySelector('main')?.append(box)
  box.showModal()
  return box
}
