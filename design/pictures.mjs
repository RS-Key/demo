// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

// Takes the pictures of the board for people who ask for less motion, with the scene of the page.
// Run it after a change of the model, src/scene.ts or src/pose.ts. It needs the Chromium of Playwright:
//   node design/pictures.mjs && npx biome format --write src/pictures.ts

import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('..', import.meta.url))
const code = `
import { boardScene } from './src/scene.ts'
import { LIVE, REST } from './src/pose.ts'
// Centimeters with the shadow, and dots for one centimeter: twice the largest size on the page.
const views = {
  rest: { turn: REST, width: 7.6, height: 9.4, dots: 80 },
  live: { turn: LIVE, width: 7.6, height: 9.4, dots: 150 },
}
const round = (p) => ({ x: +p.x.toFixed(4), y: +p.y.toFixed(4) })
window.take = async () => {
  const canvas = document.createElement('canvas')
  const scene = await boardScene(canvas)
  scene.show(new Uint8ClampedArray(240 * 320 * 4).map((_, i) => (i % 4 === 3 ? 255 : 0)))
  const files = {}
  const places = {}
  for (const [name, { turn, width, height, dots }] of Object.entries(views)) {
    const box = { x: 0, y: 0, width: width * dots, height: height * dots }
    const pose = { x: box.width / 2, y: box.height / 2, scale: dots, ...turn }
    for (const dark of [false, true]) {
      scene.theme(dark)
      scene.draw(pose, box, name === 'live')
      // The scene has two dots for each one here. That makes the edges smooth.
      const out = document.createElement('canvas')
      out.width = box.width
      out.height = box.height
      const context = out.getContext('2d')
      context.imageSmoothingQuality = 'high'
      context.drawImage(canvas, 0, 0, out.width, out.height)
      files[name + (dark ? '-dark' : '-light')] = out.toDataURL('image/webp', 0.86).split(',')[1]
    }
    scene.draw({ ...pose, x: 0, y: 0, scale: 1 }, { x: 0, y: 0, width: 1, height: 1 }, name === 'live')
    const { panel, ...keys } = scene.controls({ ...turn, x: 0, y: 0, scale: 1 })
    places[name] = { width, height, panel: panel.map(round) }
    for (const key in keys) places[name][key] = round(keys[key])
  }
  return { files, places }
}`
const { outputFiles } = await build({
  stdin: { contents: code, resolveDir: root },
  bundle: true,
  write: false,
  format: 'iife',
  target: 'es2022',
  loader: { '.gz': 'binary' },
  alias: { 'meshoptimizer/decoder': root + 'node_modules/meshoptimizer/meshopt_decoder_reference.js' },
})
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ deviceScaleFactor: 2 })
await page.addScriptTag({ content: outputFiles[0].text })
const { files, places } = await page.evaluate(() => window.take())
await browser.close()
await mkdir(root + 'static/assets/board', { recursive: true })
for (const [name, data] of Object.entries(files))
  await writeFile(root + `static/assets/board/${name}.webp`, Buffer.from(data, 'base64'))
await writeFile(
  root + 'src/pictures.ts',
  `// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

export interface Point {
  x: number
  y: number
}
// Made by design/pictures.mjs. Sizes and places in centimeters from the center of the board.
export const pictures = ${JSON.stringify(places)}
`,
)
