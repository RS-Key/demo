// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { HEIGHT, WIDTH } from './device.ts'

export type Pixels = Uint8ClampedArray<ArrayBuffer>

function panel() {
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT
  return canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D
}
const read = (context: CanvasRenderingContext2D) => context.getImageData(0, 0, WIDTH, HEIGHT).data as Pixels

/** What the board shows while the emulator is off. */
export async function restScreen() {
  const context = panel()
  const picture = new Image()
  picture.src = 'assets/home.png'
  await picture.decode()
  context.drawImage(picture, 0, 0)
  return read(context)
}

let loading: CanvasRenderingContext2D | undefined
/** What the board shows before the firmware draws. */
export function loadingScreen(version: string, part: number | undefined) {
  loading ??= panel()
  const middle = WIDTH / 2
  loading.fillStyle = '#0a0d11'
  loading.fillRect(0, 0, WIDTH, HEIGHT)
  loading.textAlign = 'center'
  loading.fillStyle = '#eef1f4'
  loading.font = '600 30px Geist, sans-serif'
  loading.fillText('RS-Key', middle, 150)
  loading.fillStyle = '#8b949e'
  loading.font = '12px "Geist Mono", monospace'
  loading.fillText(version || 'Latest release', middle, 176, WIDTH - 24)
  if (part !== undefined) {
    loading.fillStyle = '#23282f'
    loading.fillRect(60, 200, 120, 4)
    loading.fillStyle = '#4c9bff'
    loading.fillRect(60, 200, Math.round(120 * part), 4)
  }
  return read(loading)
}
