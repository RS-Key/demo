// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { button, el } from './ui.ts'

type Choice = string | [string, string]
let sequence = 0
let dismiss: (() => void) | undefined

export function closePicker() {
  dismiss?.()
}

// Keep the trigger and popup as siblings. An option click must never activate the trigger.
export function picker(name: string, choices: Choice[], current: string, help?: HTMLElement) {
  const trigger = button('', () => (list.hidden ? open() : close()), 'picker-trigger')
  const list = el('div', 'picker-options')
  const node = el('div', 'field picker', el('span', '', name, help), trigger, list)
  list.id = 'choices-' + ++sequence
  list.hidden = true
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-label', name)
  trigger.setAttribute('role', 'combobox')
  trigger.setAttribute('aria-label', name)
  trigger.setAttribute('aria-controls', list.id)
  trigger.setAttribute('aria-haspopup', 'listbox')
  trigger.setAttribute('aria-expanded', 'false')
  let items: [string, string][] = []
  let selected = 0,
    active = 0,
    prefix = '',
    typedAt = 0
  function set(index: number) {
    selected = index
    trigger.textContent = items[index]?.[1] ?? ''
    for (const [i, opt] of Array.from(list.children).entries())
      opt.setAttribute('aria-selected', String(index === i))
  }
  function replace(choices: Choice[], value: string) {
    close()
    items = choices.map((c) => (typeof c === 'string' ? [c, c] : c))
    list.replaceChildren(
      ...items.map(([, text], i) => {
        const item = el('div', '', text)
        item.id = list.id + '-' + i
        item.setAttribute('role', 'option')
        item.onclick = () => commit(i)
        return item
      }),
    )
    set(
      Math.max(
        0,
        items.findIndex(([v]) => v === value),
      ),
    )
  }
  function outside(e: Event) {
    if (!node.contains(e.target as Node)) close()
  }
  function close() {
    if (list.hidden) return
    list.hidden = true
    trigger.setAttribute('aria-expanded', 'false')
    trigger.removeAttribute('aria-activedescendant')
    document.removeEventListener('pointerdown', outside, true)
    document.removeEventListener('focusin', outside, true)
    window.removeEventListener('resize', position)
    dismiss = undefined
    prefix = ''
  }
  function highlight(index: number) {
    list.children[active]?.classList.remove('highlight')
    active = Math.min(items.length - 1, Math.max(0, index))
    const option = list.children[active] as HTMLElement
    option.classList.add('highlight')
    trigger.setAttribute('aria-activedescendant', option.id)
    const bottom = option.offsetTop + option.clientHeight
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight
  }
  function position() {
    const rect = trigger.getBoundingClientRect()
    const above = rect.top
    const below = innerHeight - rect.bottom
    // Allow for the gap at the trigger and a little space at the viewport edge.
    const inset = 14
    const upward = below < list.scrollHeight + inset && above > below
    list.classList.toggle('above', upward)
    list.style.setProperty('--room', Math.max(0, (upward ? above : below) - inset) + 'px')
  }
  function open() {
    if (!list.hidden || !items.length) return
    closePicker()
    dismiss = close
    trigger.focus({ preventScroll: true })
    list.hidden = false
    position()
    window.addEventListener('resize', position)
    trigger.setAttribute('aria-expanded', 'true')
    highlight(selected)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
  }
  function commit(index: number) {
    close()
    if (index === selected) return
    set(index)
    control.onchange?.()
    trigger.dispatchEvent(new Event('change', { bubbles: true }))
  }
  list.onmousedown = (e) => e.preventDefault()
  trigger.onkeydown = (e) => {
    if (e.metaKey || e.ctrlKey) return
    if (e.key === 'Tab') {
      close()
      return
    }
    if (e.key === 'Escape') {
      if (!list.hidden) {
        e.preventDefault()
        close()
      }
      return
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      if (!e.repeat) {
        if (list.hidden) open()
        else commit(active)
      }
      return
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault()
      const closed = list.hidden
      open()
      if (e.key === 'Home') highlight(0)
      else if (e.key === 'End') highlight(items.length - 1)
      else if (!closed) highlight(active + (e.key === 'ArrowDown' ? 1 : -1))
    } else if (e.key.length === 1 && !e.altKey) {
      e.preventDefault()
      open()
      prefix = (e.timeStamp - typedAt < 700 ? prefix : '') + e.key.toLowerCase()
      typedAt = e.timeStamp
      const i = items.findIndex(([, s]) => s.toLowerCase().startsWith(prefix))
      if (i !== -1) highlight(i)
    }
  }
  const control = {
    node,
    trigger,
    replace,
    onchange: undefined as (() => void) | undefined,
    get value() {
      return items[selected]?.[0] ?? ''
    },
    set value(v: string) {
      set(items.findIndex(([value]) => value === v))
    },
  }
  replace(choices, current)
  return control
}
