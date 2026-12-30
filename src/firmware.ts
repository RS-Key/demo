// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { Decompress } from 'fzstd'
import { type Bytes, check, hex, object, sha256 } from './bytes.ts'
import type { Firmware } from './device.ts'

const RELEASES = 'https://flash.rskey.dev/api/'
const PREVIEWS = 'https://rskey.fob.wtf/api/'
const VARIANTS = ['display', 'board-waveshare-touch-lcd']
/** Earlier firmware never draws on the emulated panel. */
const OLDEST = [0, 4, 11]
const MAX_IMAGE = 32 * 1024 * 1024
const MAX_ARCHIVE = 100 * 1024 * 1024
const BLOCK = 512

interface File {
  size: number
  sha256: string
}
export interface Image extends File {
  version: string
  url: string
  /** Preview builds are one archive with an image for each board. */
  archive?: File & { member: string }
}

function file(value: unknown, limit: number): File {
  check(object(value), 'The firmware list has an invalid file.')
  const { size, sha256 } = value
  check(
    typeof size === 'number' && Number.isInteger(size) && size > 0 && size <= limit,
    'The firmware list has an invalid size.',
  )
  check(
    typeof sha256 === 'string' && /^[0-9a-f]{64}$/.test(sha256),
    'The firmware list has an invalid SHA-256.',
  )
  return { size, sha256 }
}
export function runs(tag: string) {
  const parts = /^v(\d+)\.(\d+)\.(\d+)/.exec(tag)?.slice(1).map(Number)
  if (!parts) return false
  const at = parts.findIndex((n, i) => n !== OLDEST[i])
  return at < 0 || parts[at] > OLDEST[at]
}

/** The named release, or else the newest stable one that has an image for the display. */
export function fromReleases(manifest: unknown, tag?: string): Image {
  check(object(manifest) && Array.isArray(manifest.releases), 'The list of releases is invalid.')
  check(!tag || runs(tag), `The emulator needs v${OLDEST.join('.')} or later.`)
  for (const release of manifest.releases) {
    if (!object(release) || typeof release.tag !== 'string' || !Array.isArray(release.assets)) continue
    if (tag ? release.tag !== tag : release.prerelease || !runs(release.tag)) continue
    const name = `rs-key-${release.tag}-display.uf2`
    const asset = release.assets.find((a) => object(a) && a.name === name)
    if (!asset) continue
    const { size, sha256 } = file(asset, MAX_IMAGE)
    check(Number.isSafeInteger(asset.id), 'The firmware list has an invalid file.')
    const query = new URLSearchParams({ tag: release.tag, name, sha256, size: String(size) })
    return { version: release.tag, size, sha256, url: `${RELEASES}assets/${asset.id}?${query}` }
  }
  throw Error(
    tag ? `${tag} has no firmware for this display.` : 'No release has firmware for this display.',
  )
}
export function fromBuild(build: unknown, id: string): Image {
  check(object(build) && Array.isArray(build.assets), 'The preview build is invalid.')
  const asset = VARIANTS.map((v) =>
    (build.assets as unknown[]).find((a) => object(a) && a.variant === v),
  ).find(Boolean)
  check(object(asset), 'This preview build has no firmware for this display.')
  const image = { version: 'build ' + id.split(':')[0], ...file(asset, MAX_IMAGE) }
  if (!object(build.storage) || build.storage.format !== 'tar.zst') {
    check(Number.isSafeInteger(asset.id), 'The preview build has an invalid file.')
    return { ...image, url: `${PREVIEWS}preview-assets/${asset.id}` }
  }
  return {
    ...image,
    url: `${PREVIEWS}preview-archives/${encodeURIComponent(id)}`,
    archive: { ...file(build.storage, MAX_ARCHIVE), member: `firmware-${asset.variant}.uf2` },
  }
}
async function answer(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal })
  if (response.status === 404) throw Error('The flasher does not have this build.')
  check(response.ok, `The list of firmware did not load (${response.status}).`)
  return (await response.json()) as unknown
}
export async function locate(firmware: Firmware | undefined, signal: AbortSignal) {
  return firmware?.source === 'preview'
    ? fromBuild(await answer(PREVIEWS + 'previews/' + encodeURIComponent(firmware.id), signal), firmware.id)
    : fromReleases(await answer(RELEASES + 'releases', signal), firmware?.id)
}

export function unpack(archive: Bytes, member: string, size: number): Bytes {
  const parts: Uint8Array[] = []
  let total = 0
  const stream = new Decompress((part) => {
    total += part.length
    check(total <= MAX_ARCHIVE, 'The preview archive is too large.')
    parts.push(part)
  })
  const step = 1 << 16
  for (let at = 0; at < archive.length; at += step)
    stream.push(archive.subarray(at, at + step), at + step >= archive.length)
  const tar = new Uint8Array(total)
  let end = 0
  for (const part of parts) {
    tar.set(part, end)
    end += part.length
  }
  const text = (from: number, length: number) =>
    new TextDecoder().decode(tar.subarray(from, from + length)).replace(/\0.*$/s, '')
  for (let at = 0; at + BLOCK <= total && tar[at]; ) {
    const octal = text(at + 124, 12).trim()
    check(/^[0-7]+$/.test(octal), 'The preview archive is damaged.')
    const length = Number.parseInt(octal, 8)
    const start = at + BLOCK
    check(start + length <= total, 'The preview archive is damaged.')
    if (text(at, 100) === member) {
      check(length === size, 'The preview archive has an image of a different size.')
      return tar.slice(start, start + length)
    }
    at = start + Math.ceil(length / BLOCK) * BLOCK
  }
  throw Error('The preview archive has no image for this display.')
}
/** Loads the image and checks it. `progress` gets a part from 0 to 1. */
export async function download(image: Image, progress: (part: number) => void, signal: AbortSignal) {
  const expected = image.archive ?? image
  const response = await fetch(image.url, { signal })
  check(response.ok && response.body, `The firmware did not load (${response.status}).`)
  const data = new Uint8Array(expected.size)
  const reader = response.body.getReader()
  let at = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    check(at + value.length <= data.length, 'The firmware is larger than expected.')
    data.set(value, at)
    at += value.length
    progress(at / data.length)
  }
  check(at === data.length, 'The firmware download stopped early.')
  check(hex(await sha256(data)) === expected.sha256, 'The firmware does not match its SHA-256.')
  if (!image.archive) return data
  const unpacked = unpack(data, image.archive.member, image.size)
  check(hex(await sha256(unpacked)) === image.sha256, 'The firmware does not match its SHA-256.')
  return unpacked
}
