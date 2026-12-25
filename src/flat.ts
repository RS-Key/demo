// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { HEIGHT, WIDTH } from './device.ts'
import { type Point, pictures } from './pictures.ts'
import type { Renderer } from './scene.ts'
import { el } from './ui.ts'

/** Row-major 3 by 3 matrix that puts the unit square on four corners, clockwise from the top left. */
export function onto([a, b, c, d]: Point[]) {
  const [ux, uy] = [b.x - c.x, b.y - c.y]
  const [vx, vy] = [d.x - c.x, d.y - c.y]
  const [sx, sy] = [a.x - b.x + c.x - d.x, a.y - b.y + c.y - d.y]
  const area = ux * vy - vx * uy
  const g = (sx * vy - vx * sy) / area
  const h = (ux * sy - sx * uy) / area
  return [
    b.x - a.x + g * b.x,
    d.x - a.x + h * d.x,
    a.x,
    b.y - a.y + g * b.y,
    d.y - a.y + h * d.y,
    a.y,
    g,
    h,
    1,
  ]
}
/** The place in the unit square for a point, or nothing when the point is outside the corners. */
export function within(corners: Point[], { x, y }: Point): Point | undefined {
  const [a, b, c, d, e, f, g, h, i] = onto(corners)
  const w = (d * h - e * g) * x + (b * g - a * h) * y + (a * e - b * d)
  const at = {
    x: ((e * i - f * h) * x + (c * h - b * i) * y + (b * f - c * e)) / w,
    y: ((f * g - d * i) * x + (a * i - c * g) * y + (c * d - a * f)) / w,
  }
  if (at.x >= 0 && at.x < 1 && at.y >= 0 && at.y < 1) return at
}

/** Finished pictures of the board for people who ask for less motion. Only the screen changes. */
export async function flatBoard(surface: HTMLElement, dark: boolean): Promise<Renderer> {
  const source = (name: 'rest' | 'live', isDark: boolean) =>
    `assets/board/${name}-${isDark ? 'dark' : 'light'}.webp`
  const image = (name: 'rest' | 'live') => {
    const node = el('img')
    node.alt = ''
    node.src = source(name, dark)
    return node
  }
  const images = { rest: image('rest'), live: image('live') }
  const small = el('canvas')
  small.width = WIDTH
  small.height = HEIGHT
  const screen = el('canvas')
  const [from, to] = [small, screen].map((c) => c.getContext('2d') as CanvasRenderingContext2D)
  surface.append(images.rest, images.live, screen)
  await Promise.all([images.rest.decode(), images.live.decode()])

  let corners: Point[] = []
  let sharp = 0
  function paint() {
    if (!sharp) return
    to.imageSmoothingEnabled = sharp < 1
    to.imageSmoothingQuality = 'high'
    to.drawImage(small, 0, 0, screen.width, screen.height)
  }
  return {
    draw(pose, box, open) {
      const name = open ? 'live' : 'rest'
      images.rest.hidden = open
      images.live.hidden = !open
      const { width, height, panel } = pictures[name]
      const [x, y] = [pose.x - box.x, pose.y - box.y]
      Object.assign(images[name].style, {
        left: x - (width / 2) * pose.scale + 'px',
        top: y - (height / 2) * pose.scale + 'px',
        width: width * pose.scale + 'px',
        height: height * pose.scale + 'px',
      })
      const local = panel.map((p) => ({ x: x + p.x * pose.scale, y: y + p.y * pose.scale }))
      corners = local.map((p) => ({ x: p.x + box.x, y: p.y + box.y }))
      // Whole steps keep the pixels of the panel square. A small board gets a smoothly reduced screen,
      // because the browser would drop lines.
      const across = Math.abs(local[1].x - local[0].x) * (devicePixelRatio || 1)
      const next =
        across > WIDTH / 2 ? Math.ceil(across / WIDTH) : 1 / Math.min(4, Math.floor(WIDTH / across))
      if (next !== sharp) {
        sharp = next
        screen.width = WIDTH * sharp
        screen.height = HEIGHT * sharp
        paint()
      }
      const [a, b, c, d, e, f, g, h] = onto(local)
      const [w, t] = [screen.width, screen.height]
      const matrix = [a / w, d / w, 0, g / w, b / t, e / t, 0, h / t, 0, 0, 1, 0, c, f, 0, 1]
      screen.style.transform = `matrix3d(${matrix.map((n) => n.toFixed(12)).join()})`
    },
    show(pixels) {
      from.putImageData(new ImageData(pixels, WIDTH, HEIGHT), 0, 0)
      paint()
    },
    push() {},
    hit() {
      return undefined
    },
    pixel(x, y) {
      const at = corners.length ? within(corners, { x, y }) : undefined
      return at && { x: Math.floor(at.x * WIDTH), y: Math.floor(at.y * HEIGHT) }
    },
    controls(pose) {
      const place = (p: Point) => ({ x: pose.x + p.x * pose.scale, y: pose.y + p.y * pose.scale })
      const { panel, boot, reset, wake } = pictures.live
      return { panel: panel.map(place), boot: place(boot), reset: place(reset), wake: place(wake) }
    },
    theme(isDark) {
      for (const name of ['rest', 'live'] as const) {
        const next = source(name, isDark)
        if (images[name].getAttribute('src') !== next) images[name].src = next
      }
    },
    dispose() {
      surface.replaceChildren()
    },
  }
}
