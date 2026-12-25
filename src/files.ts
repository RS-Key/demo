// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { button, el, errorBox, input } from './ui.ts'

export function filePicker(label: string, count: number, hint: string, accept = '') {
  const file = input(label, '', '', 'file')
  file.hidden = true
  file.multiple = count > 1
  file.accept = accept
  const choose = button(
    file.multiple ? 'Choose files' : 'Choose file',
    () => file.click(),
    'button',
    'upload',
  )
  const list = el('div', 'file-list')
  const status = el('div')
  status.setAttribute('role', 'status')
  const drop = el('div', 'drop-zone', file, choose, el('span', 'muted', hint))
  const node = el('fieldset', 'files', el('legend', 'label', label), drop, list, status)
  let files: File[] = []
  function set(next: File[]) {
    status.replaceChildren()
    if (next.length > count) {
      status.append(errorBox('Select up to ' + count + (count === 1 ? ' file.' : ' files.')))
      return
    }
    files = next
    list.replaceChildren()
    files.forEach((f, index) => {
      const remove = button(
        '',
        () => {
          set(files.filter((_, i) => index !== i))
          choose.focus()
        },
        'dismiss',
        'close',
      )
      remove.setAttribute('aria-label', 'Remove ' + f.name)
      list.append(
        el('div', '', el('span', '', f.name), el('small', '', Math.ceil(f.size / 1024) + ' KB'), remove),
      )
    })
    if (file.multiple && files.length)
      status.append(el('small', '', files.length + ' of ' + count + ' selected'))
  }
  function add(incoming: File[]) {
    if (!incoming.length || node.disabled) return
    const next = file.multiple ? files.slice() : []
    for (const f of incoming) {
      if (
        !next.some(
          (item) => item.name === f.name && item.lastModified === f.lastModified && item.size === f.size,
        )
      )
        next.push(f)
    }
    set(next)
  }
  file.onchange = () => {
    add(Array.from(file.files ?? []))
    file.value = ''
  }
  drop.ondragover = (event) => {
    event.preventDefault()
    if (!node.disabled) drop.classList.add('over')
  }
  drop.ondragleave = () => drop.classList.remove('over')
  drop.ondrop = (event) => {
    event.preventDefault()
    drop.classList.remove('over')
    add(Array.from(event.dataTransfer?.files ?? []))
  }
  return {
    node,
    get files() {
      return files
    },
    clear: () => set([]),
  }
}
