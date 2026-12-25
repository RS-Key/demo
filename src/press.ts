// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

/** The firmware looks at the button every 100 ms on some screens. */
const HOLD_MS = 150
const WAITING = 8

/**
 * A button that stays down, and then up, until the firmware has seen it. The board can be slower
 * than real time, so a short click would end before the firmware looks. Times are of the board.
 */
export function heldButton(set: (down: boolean) => void) {
  const waiting: boolean[] = []
  let left = 0
  const next = () => {
    if (left > 0 || !waiting.length) return
    set(waiting.shift() as boolean)
    left = HOLD_MS
  }
  return {
    push(down: boolean) {
      // A press that does not fit is left out together with its release.
      if (down ? waiting.length >= WAITING : waiting.at(-1) === false) return
      waiting.push(down)
      next()
    },
    /** The board has run for this time. */
    ran(ms: number) {
      left -= ms
      next()
    },
  }
}
