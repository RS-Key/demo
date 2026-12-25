// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import assert from 'node:assert/strict'
import test from 'node:test'
import { onto, within } from '../src/flat.ts'
import { pictures } from '../src/pictures.ts'

test('a touch on a turned screen finds the panel pixel below it', () => {
  for (const { panel } of Object.values(pictures)) {
    const [a, b, c, d, e, f, g, h, i] = onto(panel)
    for (const [u, v] of [
      [0.001, 0.001],
      [0.999, 0.001],
      [0.999, 0.999],
      [0.3, 0.8],
    ]) {
      const w = g * u + h * v + i
      const at = within(panel, { x: (a * u + b * v + c) / w, y: (d * u + e * v + f) / w })
      assert.ok(at && Math.abs(at.x - u) < 1e-9 && Math.abs(at.y - v) < 1e-9)
    }
    assert.equal(within(panel, { x: panel[0].x - 0.05, y: panel[0].y }), undefined)
    assert.equal(within(panel, { x: 0, y: panel[2].y + 0.5 }), undefined)
  }
})
