// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { type Device, type Firmware, type Status, emulator, firmwareName } from './device.ts'
import type { News, Order } from './emulator.worker.ts'
import type { Trace } from './trace.ts'
import { hook, type Result } from './hooks.ts'
import { DATABASE } from './keystore.ts'
import { button, el } from './ui.ts'

/** By now a board has drawn its first picture, also on a slow computer. */
const BLANK_MS = 40_000
const CLOSE_MS = 3000

/** One board at a time keeps the flash. The next one waits until the last one is saved. */
let closing: Promise<void> = Promise.resolve()
let running: { stop(): void; again(): void } | undefined

/** The accounts of one site on the key. The key does not say which one to use. */
function choose(names: string[], signal?: AbortSignal) {
  return new Promise<number | null>((resolve) => {
    const dialog = el('dialog', 'choose')
    const done = (index: number | null) => {
      dialog.remove()
      resolve(index)
    }
    dialog.setAttribute('aria-labelledby', 'choose-title')
    const title = el('h2', '', 'Choose a passkey')
    title.id = 'choose-title'
    dialog.append(
      title,
      ...names.map((name, i) => button(name, () => done(i), 'button')),
      button('Cancel', () => done(null), 'minor'),
    )
    dialog.addEventListener('cancel', () => done(null))
    signal?.addEventListener('abort', () => done(null), { once: true })
    document.body.append(dialog)
    dialog.showModal()
  })
}

/** Starts the board and takes the WebAuthn calls of this page until it is disposed. */
export function emulate(
  firmware: Firmware | undefined,
  events: {
    frame(pixels: Uint8ClampedArray<ArrayBuffer>): void
    status(status: Status): void
    restart(): void
  },
): Device {
  let version = firmware ? firmwareName(firmware) : ''
  let worker: Worker | undefined
  let over = false
  let drawn = false
  let blank = 0
  let closed = () => {}
  const observers = new Map<number, Trace>()
  const answers = new Map<number, (result: Result) => void>()
  const orders: Order[] = [{ type: 'start', firmware }]
  const send = (order: Order) => {
    if (over) return
    if (worker) worker.postMessage(order)
    else orders.push(order)
  }
  const tell = (status: Omit<Status, 'version'>) => events.status({ ...status, version })
  const unhook = hook(
    {
      call: (call, trace) =>
        new Promise((resolve) => {
          if (trace) observers.set(call.id, trace)
          answers.set(call.id, resolve)
          send({ type: 'call', call })
        }),
      cancel(id) {
        observers.delete(id)
        answers.delete(id)
        send({ type: 'cancel', id })
      },
    },
    choose,
  )
  emulator.active = true
  emulator.version = version

  /** After this, the calls go to the browser again. */
  function finish(why: string) {
    if (over) return false
    over = true
    clearTimeout(blank)
    unhook()
    emulator.active = false
    document.removeEventListener('visibilitychange', flush)
    if (running === self) running = undefined
    for (const answer of answers.values()) answer({ lost: why })
    observers.clear()
    answers.clear()
    return true
  }
  function stop() {
    if (!finish('the emulator was closed')) return
    const old = worker
    if (!old) return
    closing = new Promise<void>((resolve) => {
      closed = resolve
      setTimeout(resolve, CLOSE_MS)
      old.postMessage({ type: 'close' } satisfies Order)
    }).then(() => old.terminate())
  }
  function fail(message: string) {
    if (!finish('the emulator stopped')) return
    worker?.terminate()
    tell({ phase: 'failed', text: message })
  }
  const flush = () => document.hidden && send({ type: 'flush' })
  const self = { stop, again: events.restart }
  running = self

  function hear({ data }: MessageEvent<News>) {
    if (data.type === 'closed') return closed()
    if (over) return
    if (data.type === 'loading') {
      version = emulator.version = data.version
      tell({ phase: 'loading', text: 'Downloading firmware…', part: data.part })
    } else if (data.type === 'frame') {
      const pixels = new Uint8ClampedArray(data.pixels)
      drawn ||= new Uint32Array(data.pixels).some((pixel) => pixel !== 0xff000000)
      if (drawn) events.frame(pixels)
    } else if (data.type === 'packet') {
      observers.get(data.id)?.(data.packet)
    } else if (data.type === 'outcome') {
      observers.delete(data.id)
      answers.get(data.id)?.(data.outcome)
      answers.delete(data.id)
    } else if (data.type === 'unsaved') {
      tell({ phase: 'running', text: 'This browser did not save the key: ' + data.message })
    } else if (data.type === 'failed') fail(data.message)
    else {
      const { state, reason } = data
      blank ||= window.setTimeout(() => {
        if (!drawn) fail('This firmware does not draw in the emulator.')
      }, BLANK_MS)
      const text = {
        Starting: 'Starting…',
        Ready: 'Passkey requests go here.',
        Asking: 'Answer on the display.',
        Offline: 'USB is off. ' + reason,
        Bootloader: 'The board is in its bootloader. Press RESET.',
        Dead: 'The firmware stopped. Press RESET.',
      }[state]
      tell({ phase: !drawn ? 'starting' : state === 'Asking' ? 'asking' : 'running', text })
    }
  }
  tell({ phase: 'loading', text: 'Downloading firmware…', part: 0 })
  document.addEventListener('visibilitychange', flush)
  closing.then(() => {
    if (over) return
    worker = new Worker(EMULATOR_WORKER, { type: 'module' })
    worker.onmessage = hear
    worker.onerror = (event) => fail(event.message || 'The emulator did not load.')
    for (const order of orders.splice(0)) worker.postMessage(order)
  })
  return {
    press: (x, y) => send({ type: 'press', x, y }),
    release: () => send({ type: 'release' }),
    button(key, down) {
      if (key === 'wake') send({ type: 'button', down })
      else if (key === 'reset' && down) send({ type: 'power' })
    },
    dispose: stop,
  }
}

/** Removes the emulated key with its passkeys and its firmware. An open board starts as a new one. */
export async function erase() {
  const was = running
  was?.stop()
  await closing
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DATABASE)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Close the emulator in other tabs and retry.'))
  })
  was?.again()
}
