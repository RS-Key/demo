// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import assert from 'node:assert/strict'
import test from 'node:test'
import { zstdCompressSync } from 'node:zlib'
import { hex, sha256, utf } from '../src/bytes.ts'
import { download, fromBuild, fromReleases, type Image, locate, runs, unpack } from '../src/firmware.ts'

const hash = 'ab'.repeat(32)
const release = (tag: string, extra = {}, file = {}) => ({
  tag,
  prerelease: false,
  assets: [
    { id: 1, name: `rs-key-${tag}-usb.uf2`, size: 10, sha256: hash },
    { id: 2, name: `rs-key-${tag}-display.uf2`, size: 20, sha256: hash, ...file },
  ],
  ...extra,
})

test('the newest stable release with a display image is the default', () => {
  const list = {
    releases: [
      release('v0.7.0-rc.1', { prerelease: true }),
      release('v0.6.0', { assets: [] }),
      release('v0.5.0'),
      release('v0.4.11'),
    ],
  }
  const latest = fromReleases(list)
  assert.equal(latest.version, 'v0.5.0')
  assert.equal(latest.size, 20)
  assert.equal(
    latest.url,
    `https://flash.rskey.dev/api/assets/2?tag=v0.5.0&name=rs-key-v0.5.0-display.uf2&sha256=${hash}&size=20`,
  )
  assert.equal(fromReleases(list, 'v0.4.11').version, 'v0.4.11')
  assert.equal(fromReleases(list, 'v0.7.0-rc.1').version, 'v0.7.0-rc.1')
  assert.throws(() => fromReleases(list, 'v0.6.0'), /no firmware for this display/)
  assert.throws(() => fromReleases({ releases: [release('v0.4.10')] }), /No release/)
  assert.throws(() => fromReleases(list, 'v0.4.10'), /needs v0.4.11/)
})

test('the project flasher serves both releases and previews', async (t) => {
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url)
    return Response.json(url.endsWith('/releases')
      ? { releases: [release('v0.5.2')] }
      : { assets: [{ id: 8, variant: 'display', size: 20, sha256: hash }] })
  })
  const { signal } = new AbortController()
  const latest = await locate(undefined, signal)
  const preview = await locate({ source: 'preview', id: '12:1' }, signal)
  assert.deepEqual(calls, ['https://flash.rskey.dev/api/releases', 'https://flash.rskey.dev/api/previews/12%3A1'])
  assert.equal(new URL(latest.url).origin, 'https://flash.rskey.dev')
  assert.equal(new URL(preview.url).origin, 'https://flash.rskey.dev')
})

test('releases before v0.4.11 do not run', () => {
  for (const tag of ['v0.4.11', 'v0.4.12', 'v0.5.0', 'v1.0.0']) assert.ok(runs(tag), tag)
  for (const tag of ['v0.4.10', 'v0.3.99', 'nightly', '']) assert.ok(!runs(tag), tag)
})

test('an invalid list of firmware is refused', () => {
  for (const bad of [null, [], {}, { releases: {} }]) assert.throws(() => fromReleases(bad))
  for (const file of [{ size: 0 }, { size: 1.5 }, { size: 2 ** 40 }, { sha256: 'x' }, { id: '../2' }])
    assert.throws(() => fromReleases({ releases: [release('v0.5.0', {}, file)] }), JSON.stringify(file))
})

test('a preview build is one file or an archive', () => {
  const assets = [
    { id: 7, variant: 'usb', size: 5, sha256: hash },
    { id: 8, variant: 'board-waveshare-touch-lcd', size: 6, sha256: hash },
  ]
  assert.deepEqual(fromBuild({ assets }, '12:1'), {
    version: 'build 12',
    size: 6,
    sha256: hash,
    url: 'https://flash.rskey.dev/api/preview-assets/8',
  })
  const storage = { format: 'tar.zst', size: 9, sha256: hash }
  const packed = fromBuild({ assets, storage }, '12:1')
  assert.equal(packed.url, 'https://flash.rskey.dev/api/preview-archives/12%3A1')
  assert.equal(packed.archive?.member, 'firmware-board-waveshare-touch-lcd.uf2')
  assert.throws(() => fromBuild({ assets: assets.slice(0, 1) }, '12:1'), /no firmware for this display/)
})

function tar(files: Record<string, Uint8Array>) {
  const parts = Object.entries(files).flatMap(([name, data]) => {
    const head = Buffer.alloc(512)
    head.write(name)
    head.write(data.length.toString(8).padStart(11, '0'), 124)
    return [head, data, Buffer.alloc((512 - (data.length % 512)) % 512)]
  })
  return new Uint8Array(zstdCompressSync(Buffer.concat([...parts, Buffer.alloc(1024)])))
}
const image = crypto.getRandomValues(new Uint8Array(1300))

test('one image comes out of the preview archive', () => {
  const archive = tar({ 'a.uf2': utf('first'), 'b.uf2': image })
  assert.deepEqual(unpack(archive, 'b.uf2', 1300), image)
  assert.throws(() => unpack(archive, 'b.uf2', 1299), /different size/)
  assert.throws(() => unpack(archive, 'c.uf2', 1300), /no image/)
  assert.throws(() => unpack(archive.slice(0, 60), 'b.uf2', 1300))
})

test('a download must have the expected size and SHA-256', async (t) => {
  const archive = tar({ 'b.uf2': image })
  const answers: Record<string, Uint8Array<ArrayBuffer>> = {
    image,
    archive,
    short: image.slice(1),
    long: new Uint8Array(1301),
    other: new Uint8Array(1300),
  }
  t.mock.method(globalThis, 'fetch', async (url: string) =>
    answers[url] ? new Response(answers[url]) : new Response('', { status: 503 }),
  )
  const file = { version: 'v0.5.0', size: 1300, sha256: hex(await sha256(image)) }
  const parts: number[] = []
  const load = (from: Image) => download(from, (part) => parts.push(part), new AbortController().signal)
  assert.deepEqual(await load({ ...file, url: 'image' }), image)
  assert.equal(parts.at(-1), 1)
  const packed = { size: archive.length, sha256: hex(await sha256(archive)), member: 'b.uf2' }
  assert.deepEqual(await load({ ...file, url: 'archive', archive: packed }), image)
  await assert.rejects(load({ ...file, sha256: hash, url: 'archive', archive: packed }), /SHA-256/)
  await assert.rejects(load({ ...file, url: 'short' }), /stopped early/)
  await assert.rejects(load({ ...file, url: 'long' }), /larger/)
  await assert.rejects(load({ ...file, url: 'other' }), /SHA-256/)
  await assert.rejects(load({ ...file, url: 'missing' }), /503/)
})
