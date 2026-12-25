// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import assert from 'node:assert/strict'
import test from 'node:test'
import { heldButton } from '../src/press.ts'

function board() {
  const seen: [number, boolean][] = []
  let now = 0
  const button = heldButton((down) => seen.push([now, down]))
  const run = (ms: number) => {
    for (let i = 0; i < ms; i++) {
      now++
      button.ran(1)
    }
  }
  return { button, run, seen }
}

test('the board sees each short click of the button', () => {
  const { button, run, seen } = board()
  for (const down of [true, false, true, false]) button.push(down)
  run(1000)
  assert.deepEqual(
    seen.map(([, down]) => down),
    [true, false, true, false],
  )
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i][0] - seen[i - 1][0] >= 150)
})

test('a long press lasts as long as the finger', () => {
  const { button, run, seen } = board()
  button.push(true)
  run(700)
  button.push(false)
  assert.deepEqual(seen, [
    [0, true],
    [700, false],
  ])
})

test('many clicks never leave the button down', () => {
  const { button, run, seen } = board()
  for (let i = 0; i < 50; i++) {
    button.push(true)
    button.push(false)
  }
  run(20000)
  assert.ok(seen.length < 20)
  assert.ok(seen.every(([, down], i) => down === (i % 2 === 0)))
  assert.equal(seen.at(-1)?.[1], false)
})
