// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

export interface Point {
  x: number
  y: number
}
// Made by design/pictures.mjs. Sizes and places in centimeters from the center of the board.
export const pictures = {
  rest: {
    width: 7.6,
    height: 9.4,
    panel: [
      { x: -2.5056, y: -2.917 },
      { x: 1.275, y: -3.3406 },
      { x: 1.9822, y: 2.6254 },
      { x: -1.7718, y: 2.6695 },
    ],
    boot: { x: 2.0126, y: -2.4441 },
    reset: { x: 2.1078, y: -1.6267 },
    wake: { x: 2.2024, y: -0.8137 },
  },
  live: {
    width: 7.6,
    height: 9.4,
    panel: [
      { x: -2.2792, y: -3.1587 },
      { x: 1.9767, y: -3.2658 },
      { x: 2.0362, y: 2.6826 },
      { x: -2.187, y: 2.5953 },
    ],
    boot: { x: 2.4554, y: -2.28 },
    reset: { x: 2.4629, y: -1.4738 },
    wake: { x: 2.4704, y: -0.6695 },
  },
}
