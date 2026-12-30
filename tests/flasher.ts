// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { createHash } from 'node:crypto'
import type { Page } from '@playwright/test'

/** A valid UF2 with one empty page. The emulated board finds no firmware in it and stays in its bootloader. */
const image = Buffer.alloc(512)
for (const [i, word] of [0x0a324655, 0x9e5d5157, 0x2000, 0x10000000, 256, 0, 1, 0xe48bff59].entries())
  image.writeUInt32LE(word, i * 4)
image.writeUInt32LE(0x0ab16f30, 508)

export const BOOTLOADER = 'The board is in its bootloader. Press RESET.'

/** Answers in place of the flasher API. The result lists the paths that the page asked for. */
export async function flasher(page: Page, firmware = image) {
  const file = { size: firmware.length, sha256: createHash('sha256').update(firmware).digest('hex') }
  const seen: string[] = []
  const state = { down: false }
  await page.context().route(/^https:/, (route) => {
    const { hostname, pathname } = new URL(route.request().url())
    seen.push(pathname)
    if (state.down) return route.abort()
    const headers = { 'access-control-allow-origin': '*' }
    const preview = pathname.startsWith('/api/preview')
    if (hostname !== (preview ? 'rskey.fob.wtf' : 'flash.rskey.dev')) return route.abort()
    if (pathname === '/api/releases') {
      const releases = ['v0.5.1', 'v0.5.0'].map((tag, id) => ({
        tag,
        prerelease: false,
        assets: [{ id, name: `rs-key-${tag}-display.uf2`, ...file }],
      }))
      return route.fulfill({ headers, json: { releases } })
    }
    if (pathname === '/api/previews/49474697139%3A1')
      return route.fulfill({ headers, json: { assets: [{ id: 9, variant: 'display', ...file }] } })
    if (/^\/api\/(assets\/[01]|preview-assets\/9)$/.test(pathname))
      return route.fulfill({ headers, body: firmware })
    return route.fulfill({ headers, status: 404 })
  })
  return { seen, state }
}
