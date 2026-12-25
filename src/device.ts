// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

export const WIDTH = 240
export const HEIGHT = 320

export type Key = 'boot' | 'reset' | 'wake'

/** The board as the page sees it. */
export interface Device {
  /** The finger is at this panel pixel, or has moved there. */
  press(x: number, y: number): void
  release(): void
  button(key: Key, down: boolean): void
  dispose(): void
}
export interface Status {
  phase: 'loading' | 'starting' | 'running' | 'asking' | 'failed'
  version: string
  text: string
  /** The finished part of the download, from 0 to 1. */
  part?: number
}
/** Whether the emulated key answers the WebAuthn calls of this page. */
export const emulator = { active: false, version: '' }

export interface Firmware {
  source: 'release' | 'preview'
  id: string
}
/** The build that the web flasher asked for in ?release=v0.5.0 or ?preview=49474697139:1 */
export function requested(search: string): Firmware | undefined {
  const query = new URLSearchParams(search)
  const release = query.get('release')
  if (release && /^v\d{1,4}\.\d{1,4}\.\d{1,4}(-[\w.]{1,24})?$/.test(release))
    return { source: 'release', id: release }
  const preview = query.get('preview')
  if (preview && /^\d{1,20}:\d{1,4}$/.test(preview)) return { source: 'preview', id: preview }
}
export const firmwareName = (f: Firmware) => (f.source === 'release' ? f.id : 'build ' + f.id.split(':')[0])
