// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { HEIGHT, WIDTH } from './device.ts'

export type Pixels = Uint8ClampedArray<ArrayBuffer>

export async function screen(name: 'home' | 'splash') {
  const picture = new Image()
  picture.src = `assets/${name}.png`
  await picture.decode()
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const context = canvas.getContext('2d') as CanvasRenderingContext2D
  context.drawImage(picture, 0, 0)
  return context.getImageData(0, 0, WIDTH, HEIGHT).data
}
