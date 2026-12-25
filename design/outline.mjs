// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

// Draws the outlines that stand in for the board while its model loads.
// Run it after a change of the model or of src/pose.ts:
//   node design/outline.mjs && npx biome format --write src/outline.ts

import { readFile, writeFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { MeshoptDecoder } from 'meshoptimizer/decoder'
import { Euler, Matrix4, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { DISTANCE, LIVE, REST } from '../src/pose.ts'

const DOTS = 200 // for one centimeter
const [WIDTH, HEIGHT] = [8 * DOTS, 10 * DOTS]
const EXACT = 1.1 // dots that the simplified line can be off

const file = gunzipSync(await readFile(new URL('../src/models/display-board.glb.gz', import.meta.url)))
const data = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)
const model = (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(data, '')).scene
model.updateMatrixWorld(true)

function mask(pose, wanted) {
  const turn = new Matrix4().makeRotationFromEuler(new Euler(pose.pitch, pose.yaw, pose.roll, 'YXZ'))
  const dots = new Uint8Array(WIDTH * HEIGHT)
  const at = new Vector3()
  model.traverse((node) => {
    if (!node.isMesh || !wanted(node)) return
    const { position } = node.geometry.attributes
    const flat = new Float64Array(position.count * 2)
    for (let i = 0; i < position.count; i++) {
      at.fromBufferAttribute(position, i).applyMatrix4(node.matrixWorld).applyMatrix4(turn)
      const near = (DISTANCE / (DISTANCE - at.z)) * DOTS
      flat[i * 2] = WIDTH / 2 + at.x * near
      flat[i * 2 + 1] = HEIGHT / 2 - at.y * near
    }
    const index = node.geometry.index.array
    for (let i = 0; i < index.length; i += 3) {
      const [ax, ay, bx, by, cx, cy] = [0, 1, 2].flatMap((k) => [
        flat[index[i + k] * 2],
        flat[index[i + k] * 2 + 1],
      ])
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
      if (!area) continue
      const last = [Math.min(WIDTH - 1, Math.max(ax, bx, cx)), Math.min(HEIGHT - 1, Math.max(ay, by, cy))]
      for (let y = Math.max(0, Math.ceil(Math.min(ay, by, cy))); y <= last[1]; y++)
        for (let x = Math.max(0, Math.ceil(Math.min(ax, bx, cx))); x <= last[0]; x++) {
          const u = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / area
          const v = ((x - ax) * (cy - ay) - (y - ay) * (cx - ax)) / area
          if (u >= 0 && v >= 0 && u + v <= 1) dots[y * WIDTH + x] = 1
        }
    }
  })
  return dots
}

/** Follows the longest border between filled and empty dots. */
function border(dots) {
  const filled = (x, y) => x >= 0 && y >= 0 && x < WIDTH && y < HEIGHT && dots[y * WIDTH + x] === 1
  const start = dots.indexOf(1)
  let [x, y] = [start % WIDTH, Math.floor(start / WIDTH)]
  const first = [x, y]
  let [dx, dy] = [1, 0]
  const line = []
  do {
    line.push([x, y])
    // The filled side stays at the right. A corner of a dot has the dots at both sides in front of it.
    const [right, left] = [
      filled(x + (dx - dy - 1) / 2, y + (dy + dx - 1) / 2),
      filled(x + (dx + dy - 1) / 2, y + (dy - dx - 1) / 2),
    ]
    if (left) [dx, dy] = [dy, -dx]
    else if (!right) [dx, dy] = [-dy, dx]
    x += dx
    y += dy
  } while (x !== first[0] || y !== first[1])
  return line
}
function simplify(line) {
  const [a, b] = [line[0], line.at(-1)]
  const length = Math.hypot(b[0] - a[0], b[1] - a[1])
  let [most, where] = [0, 0]
  for (let i = 1; i < line.length - 1; i++) {
    const [x, y] = line[i]
    const off = length
      ? Math.abs((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / length
      : Math.hypot(x - a[0], y - a[1])
    if (off > most) [most, where] = [off, i]
  }
  if (most <= EXACT) return [a, b]
  return [...simplify(line.slice(0, where + 1)).slice(0, -1), ...simplify(line.slice(where))]
}
function path(pose, wanted) {
  const line = border(mask(pose, wanted))
  const points = simplify([...line, line[0]]).slice(0, -1)
  const text = points.map(([x, y]) =>
    [(x - WIDTH / 2) / DOTS, (y - HEIGHT / 2) / DOTS].map((n) => +n.toFixed(3)).join(' '),
  )
  return `M${text.join('L')}Z`
}
const outline = (pose) => ({
  board: path(pose, (node) => node.name !== 'screen'),
  glass: path(pose, (node) => node.material.name.startsWith('Glass')),
  screen: path(pose, (node) => node.name === 'screen'),
})
await writeFile(
  new URL('../src/outline.ts', import.meta.url),
  `// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

// Made by design/outline.mjs. The board in both poses, in centimeters from its center.
export const outlines = ${JSON.stringify({ rest: outline(REST), live: outline(LIVE) })}
`,
)
