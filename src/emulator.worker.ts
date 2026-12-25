// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

// The thread of the emulated board. It also gets the firmware, so that the page itself needs no
// access to the network.

import { parseAuth } from './protocol.ts'
import type { Packet } from './trace.ts'
import type { Firmware } from './device.ts'
import { download, locate } from './firmware.ts'
import type { Request, Result } from './hooks.ts'
import { holdBoard, type Kept, openStore, type Store } from './keystore.ts'
import { heldButton } from './press.ts'
import romUrl from './wasm/bootrom.bin'
import init, {
  Board,
  Call,
  State,
  Verdict,
  Verification,
  flash_size,
  last_panic,
  type Outcome,
  sector_size,
} from './wasm/rsk_emu.js'
import wasmUrl from './wasm/rsk_emu_bg.wasm'

export type Order =
  | { type: 'start'; firmware?: Firmware }
  | { type: 'press'; x: number; y: number }
  | { type: 'release' | 'power' | 'flush' | 'close' }
  | { type: 'button'; down: boolean }
  | { type: 'call'; call: Request }
  | { type: 'cancel'; id: number }
export type News =
  | { type: 'loading'; version: string; part: number }
  | { type: 'state'; state: keyof typeof State; reason: string }
  | { type: 'frame'; pixels: ArrayBuffer }
  | { type: 'packet'; id: number; packet: Packet }
  | { type: 'outcome'; id: number; outcome: Result }
  | { type: 'unsaved'; message: string }
  | { type: 'failed'; message: string }
  | { type: 'closed' }

const SLICE_MS = 12
const STEPS = 2000
// Time the board may owe after a slow spell. The rest is dropped, not raced.
const DEBT_MS = 100
const FRAME_MS = 16
const DEAD_MS = 500
// Flash is saved once it has been quiet this long, or after this much writing.
const QUIET_MS = 400
const LATEST_MS = 3000

const post = (news: News, transfer: Transferable[] = []) => postMessage(news, { transfer })
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n))
const reasonFor = (e: unknown) => (e instanceof Error ? e.message : String(e))

const loading = new AbortController()
let store: Store | undefined
let board: Board | undefined
let debt = 0
let last = 0
let frameAt = 0
let told = ''
const dirty = new Set<number>()
let burned = false
let dirtyAt = 0
let changedAt = 0
let saving = false
// Calls wait here until the key is on USB, as a browser waits for one.
const calls: Request[] = []
let current: Request | undefined
const power = heldButton((down) => board?.button(down))

function fail(error: unknown) {
  if (loading.signal.aborted) return
  // The module can tell about a panic only after it has started.
  const panic = board && last_panic()
  board = undefined
  post({ type: 'failed', message: panic || reasonFor(error) })
}

function result(o: Outcome, request: Request): Result {
  const { attested, ext } = request
  function prf(auth: Uint8Array<ArrayBuffer>) {
    if (!ext?.salts?.length) return
    const enc = parseAuth(auth).extensions?.get(request.create ? 'hmac-secret-mc' : 'hmac-secret')
    if (!(enc instanceof Uint8Array)) return
    const bytes = new Uint8Array(ext.salts.length)
    o.prf(enc, bytes)
    return bytes
  }
  switch (o.verdict) {
    case Verdict.Created: {
      const c = o.created()
      return {
        created: {
          id: c.id,
          ext: { prf: prf(c.auth_data), supported: o.supported() },
          authData: c.auth_data,
          algorithm: c.algorithm,
          publicKey: c.public_key,
          attestationObject: o.attestation_object(attested),
        },
      }
    }
    case Verdict.Asserted:
      return {
        assertions: Array.from({ length: o.count }, (_, i) => o.assertion(i)).flatMap((a, i) =>
          a
            ? {
                id: a.credential,
                ext: {
                  prf: prf(a.auth_data),
                  written: o.written(i),
                  blob: o.blob(i),
                  originalSize: o.original_size(i),
                },
                authData: a.auth_data,
                signature: a.signature,
                user: a.user,
                userName: a.user_name,
              }
            : [],
        ),
      }
    case Verdict.Status:
      return { status: o.status }
    case Verdict.NoVerification:
      return { noVerification: true }
    case Verdict.TooLarge:
      return { tooLarge: true }
    default:
      return { lost: o.message }
  }
}
function serve(on: Board) {
  while (current) {
    const p = on.packet()
    if (!p) break
    const { command, status, length, bytes, at } = p
    p.free()
    post({ type: 'packet', id: current.id, packet: { command, status, length, bytes, at } })
  }
  const outcome = on.outcome()
  if (outcome && current) {
    try {
      post({ type: 'outcome', id: current.id, outcome: result(outcome, current) })
    } catch (e) {
      post({ type: 'outcome', id: current.id, outcome: { lost: reasonFor(e) } })
    } finally {
      outcome.free()
    }
    current = undefined
  }
  if (current || on.state !== State.Ready) return
  current = calls.shift()
  if (!current) return
  const { hash, rpId, credentials, create } = current
  const verification = Verification[current.verification]
  const call = create
    ? Call.create(
        hash,
        rpId,
        create.rpName,
        create.user.id,
        create.user.name,
        create.user.displayName,
        new Int32Array(create.algorithms),
        create.discoverable,
        verification,
      )
    : Call.get(hash, rpId, verification)
  for (const id of credentials) call.list(id)
  const ext = current.ext
  if (ext?.salts) call.prf(ext.salts, random(16))
  if (ext?.cred) call.cred_blob(ext.cred)
  const blob = ext?.large
  if (blob) call.large_blob(blob.op, blob.compressed ?? new Uint8Array(), blob.size ?? 0, random(12))
  on.start(call, random(32))
}

function collect(on: Board, now: number) {
  const sectors = on.take_dirty()
  const fuses = !!on.burned()
  if (!sectors.length && !fuses) return
  if (!dirty.size && !burned) dirtyAt = now
  changedAt = now
  for (const index of sectors) dirty.add(index)
  burned ||= fuses
}
async function save(on: Board, image?: Kept) {
  while (saving) await new Promise((done) => setTimeout(done, 20))
  const indexes = [...dirty]
  if (!store || (!indexes.length && !burned && !image)) return
  saving = true
  dirty.clear()
  burned = false
  try {
    await store.save({
      sectors: indexes.map((index) => [index, on.sector(index)]),
      fuses: on.fuses(),
      image,
    })
  } catch (error) {
    for (const index of indexes) dirty.add(index)
    burned = true
    dirtyAt = changedAt = performance.now()
    post({ type: 'unsaved', message: reasonFor(error) })
  } finally {
    saving = false
  }
}

function tell(on: Board) {
  const state = State[on.state] as keyof typeof State
  const { reason } = on
  if (told === state + reason) return
  told = state + reason
  post({ type: 'state', state, reason })
}
function slice() {
  if (!board) return
  let wait = 4
  try {
    const now = performance.now()
    debt = Math.min(debt + now - last, DEBT_MS)
    last = now
    while (debt > 0.05 && performance.now() - now < SLICE_MS) {
      const ran = board.run(debt, STEPS)
      if (!ran) break
      debt -= ran
      power.ran(ran)
    }
    serve(board)
    collect(board, now)
    if (now - frameAt >= FRAME_MS) {
      const frame = board.frame()
      frameAt = now
      if (frame) post({ type: 'frame', pixels: frame.buffer }, [frame.buffer])
    }
    tell(board)
    if (!saving && (dirty.size || burned) && (now - changedAt >= QUIET_MS || now - dirtyAt >= LATEST_MS))
      save(board)
    wait = board.state === State.Dead ? DEAD_MS : debt > 0.05 ? 0 : 4
  } catch (error) {
    return fail(error)
  }
  if (wait) setTimeout(slice, wait)
  else soon.port2.postMessage(null)
}
// A zero timeout is clamped to 4 ms after a few turns. A message is not.
const soon = new MessageChannel()
soon.port1.onmessage = slice

async function firmwareFor(firmware: Firmware | undefined, kept: Kept | undefined): Promise<Kept> {
  const { signal } = loading
  const found = await locate(firmware, signal).catch((error: unknown) => {
    // Without a network, the firmware of the last visit still runs.
    if (kept && !firmware && error instanceof TypeError) return
    throw error
  })
  if (kept && (!found || (kept.name === found.sha256 && kept.version === found.version))) return kept
  if (!found) throw Error('No firmware.')
  const { version, sha256: name } = found
  // Two builds can have the same image.
  if (kept?.name === name) return { ...kept, version }
  let at = 0
  const bytes = await download(
    found,
    (part) => {
      const now = performance.now()
      if (part < 1 && now - at < 60) return
      at = now
      post({ type: 'loading', version, part })
    },
    signal,
  )
  return { name, version, bytes }
}
async function start(firmware?: Firmware) {
  if (!(await holdBoard())) throw Error('The emulator is open in another tab.')
  store = await openStore()
  const module = init({ module_or_path: fetch(wasmUrl) })
  const [kept, rom] = await Promise.all([
    module.then(() => (store as Store).load(flash_size(), sector_size())),
    fetch(romUrl).then((response) => {
      if (!response.ok) throw Error(`The boot ROM did not load (${response.status}).`)
      return response.arrayBuffer()
    }),
  ])
  const image = await firmwareFor(firmware, kept.image)
  loading.signal.throwIfAborted()
  post({ type: 'loading', version: image.version, part: 1 })
  // The seed is new on every start. The same one twice would repeat the keys.
  board = new Board(new Uint8Array(rom), image.bytes, random(32), random(8), kept.flash, kept.fuses)
  last = performance.now()
  if (image !== kept.image) save(board, image)
  slice()
}
async function close() {
  loading.abort()
  const on = board
  board = undefined
  if (on) {
    collect(on, performance.now())
    await save(on)
  }
  post({ type: 'closed' })
}

addEventListener('message', ({ data }: MessageEvent<Order>) => {
  try {
    if (data.type === 'start') start(data.firmware).catch(fail)
    else if (data.type === 'close') close()
    else if (data.type === 'call') calls.push(data.call)
    else if (data.type === 'cancel') {
      const waiting = calls.findIndex((call) => call.id === data.id)
      if (waiting >= 0) calls.splice(waiting, 1)
      else if (current?.id === data.id) board?.cancel()
    } else if (data.type === 'press') board?.press(data.x, data.y)
    else if (data.type === 'release') board?.release()
    else if (data.type === 'button') power.push(data.down)
    else if (data.type === 'power') board?.power_cycle()
    else if (board) save(board)
  } catch (error) {
    fail(error)
  }
})
