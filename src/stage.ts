// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { type Device, type Firmware, firmwareName, type Key, type Status } from './device.ts'
import { flatBoard } from './flat.ts'
import { outlines } from './outline.ts'
import { LIVE, REST } from './pose.ts'
import type { Box, Pose, Renderer } from './scene.ts'
import { type Pixels, screen } from './screens.ts'
import { button, el } from './ui.ts'

const FLIGHT_MS = 1100
const SWAY = 0.16
/** The way between the playground and the title of another page. */
const MOVE_MS = 900
/** The model fades in over its outline, waits, and starts to move slowly. */
const FADE_MS = 200
const PAUSE_MS = 200
const START_MS = 1000
/** A press on the body tilts the board by up to this angle and moves it back by this part of its size. */
const TILT = 0.1
const SINK = 0.018
/** The spring that brings the board back. It swings a little after a press. */
const SPRING = 21
const DAMPING = 0.32
/** A short click also gets this time, so that it is visible. */
const PRESS_MS = 90
/** The size of the turned board with its shadow, in centimeters. */
const REST_SIZE = { width: 6.5, height: 8.6 }
const LIVE_SIZE = { width: 5.55, height: 7.9 }
/** The names of the buttons are at the right side of the board. */
const NAMES = 58
const OPEN = 'Click to open the emulator'
const names: [Key, string][] = [
  ['boot', 'BOOT'],
  ['reset', 'RESET'],
  ['wake', 'BAT_PWR'],
]

function canDraw() {
  try {
    const probe = document.createElement('canvas').getContext('webgl2')
    probe?.getExtension('WEBGL_lose_context')?.loseContext()
    return !!probe
  } catch {
    return false
  }
}
/** The shape of the board in the same place, while its model loads. */
function skeleton() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('class', 'board-outline')
  svg.setAttribute('aria-hidden', 'true')
  const paths = (['board', 'glass', 'screen'] as const).map((name) => {
    const path = document.createElementNS(svg.namespaceURI, 'path')
    path.setAttribute('class', 'outline-' + name)
    svg.append(path)
    return { name, path }
  })
  return {
    svg,
    place(shape: keyof typeof outlines, { x, y, scale }: Pose) {
      for (const { name, path } of paths) {
        path.setAttribute('d', outlines[shape][name])
        path.setAttribute('transform', `translate(${x} ${y}) scale(${scale})`)
      }
    },
  }
}
function arrow() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 32 32')
  svg.setAttribute('aria-hidden', 'true')
  const line = document.createElementNS(svg.namespaceURI, 'path')
  line.setAttribute('d', 'M27 29C14 28 7 19 8 4M2.5 10.5 8 3.5l6 6.5')
  svg.append(line)
  return svg
}
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2)
const mix = (a: number, b: number, t: number) => a + (b - a) * t

/** The board at the right side of the playground. It comes closer when the user opens it, and the forms make room. */
export function stage(content: HTMLElement, firmware: Firmware | undefined, goHome: () => void) {
  /** The canvas of the model, or the pictures when the user asks for less motion. */
  let surface: HTMLElement = el('div', 'board-surface')
  const open = button('', () => move(true), 'board-rest')
  open.setAttribute('aria-label', OPEN)
  open.append(
    el('span', 'board-hint', arrow(), el('span', 'hint-long', OPEN), el('span', 'hint-short', 'Emulator')),
  )
  /** The place next to the title of the other pages. */
  const dock = button('', () => returnHome(), 'board-dock')
  dock.setAttribute('aria-label', OPEN)
  const panel = el('div', 'board-panel')
  panel.setAttribute('role', 'img')
  const live = el('div', 'board-live')
  live.setAttribute('role', 'group')
  live.setAttribute('aria-label', 'RS-Key display')
  live.tabIndex = -1
  const keys = names.map(([key, name]) => {
    const b = el('button', 'board-key', el('span', '', name))
    b.type = 'button'
    return { key, node: b }
  })
  const version = el('span', 'mono')
  const download = el('progress')
  download.setAttribute('aria-label', 'Firmware download')
  const message = el('span')
  message.setAttribute('role', 'status')
  const again = button('Retry', () => turnOn(), 'minor')
  const caption = el(
    'div',
    'board-caption',
    el(
      'div',
      'board-status',
      el('p', '', version, message, download),
      again,
      button('Close', () => move(false), 'minor'),
    ),
    el('p', 'board-note', 'Real RS-Key firmware, emulated in your browser.'),
  )
  live.append(panel, ...keys.map((k) => k.node), caption)
  const outline = skeleton()
  const sticky = el('div', 'board-view', outline.svg, surface, open, live)
  const layout = el('div', 'wrap workbench', el('div', 'board-stage', sticky), content)

  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  // Reading matches in an animation frame can consume a pending change in Chromium.
  let reducedMotion = motion.matches
  let scene: Renderer | undefined
  /** The screens of the board while the emulator is off and on, and the one that the scene has now. */
  let resting: Pixels | undefined
  let splash: Pixels | undefined
  let running: Pixels | undefined
  let front: Pixels | undefined
  /** Counts the starts, so that a late one does not replace a newer one. */
  let starts = 0
  let device: Device | undefined
  /** Counts the runs of the emulator, so that a closed one cannot change the page. */
  let runs = 0
  let opened = !!firmware
  /** 0 is at rest and 1 is live. */
  let progress = opened ? 1 : 0
  /** Keep the page title even when reduced motion leaves the board in the playground. */
  let pageTitle: HTMLElement | undefined
  let title: HTMLElement | undefined
  /** The last pose. The board starts from there when the page changes. */
  let current: Pose | undefined
  /** The start of the way to a new page: first in the window, then in the element with the canvas. */
  let seen: Pose | undefined
  let leaving: Pose | undefined
  let origin: Pose | undefined
  let travel = 1
  let openThere = false
  let near = 0
  let hovered = false
  let visible = false
  let frame = 0
  let last = 0
  /** When the model replaced its outline. */
  let revealed = 0
  let warm = false
  /** The time of the sway. It starts from the pose of the outline. */
  let idle = 0
  let shown = ''
  let captionHeight = 0
  /** The point of the body under the pointer, and how much of the press is left for a short click. */
  let pressed = { x: 0, y: 0 }
  let holding = false
  let hold = 0
  const springs = { x: { at: 0, speed: 0 }, y: { at: 0, speed: 0 }, sink: { at: 0, speed: 0 } }

  function fail() {
    starts++
    cancelAnimationFrame(frame)
    frame = 0
    turnOff()
    scene?.dispose()
    scene = undefined
    dock.remove()
    title?.classList.remove('docked')
    layout.dataset.board = 'none'
  }
  function tell({ phase, version: name, text, part }: Status) {
    version.textContent = name
    message.dataset.phase = phase
    // Screen readers read this line again after each change.
    if (message.textContent !== text) message.textContent = text
    again.hidden = phase !== 'failed'
    panel.setAttribute('aria-label', 'Screen: ' + (phase === 'running' ? 'RS-Key' : text))
    if (phase === 'asking') sticky.scrollIntoView({ block: 'nearest' })
    download.hidden = part === undefined
    if (part !== undefined) download.value = part
    request()
  }
  /** Loads and starts the emulator. From here the passkey requests of the page go to it. */
  async function turnOn() {
    turnOff()
    running = undefined
    const run = runs
    const name = firmware ? firmwareName(firmware) : ''
    tell({ phase: 'loading', version: name, text: 'Downloading firmware…', part: 0 })
    try {
      const { emulate } = await import('./emulator.ts')
      if (run !== runs) return
      device = emulate(firmware, {
        frame(pixels) {
          running = pixels
          request()
        },
        status: tell,
        restart: turnOn,
      })
    } catch {
      if (run === runs) tell({ phase: 'failed', version: name, text: 'The emulator did not load.' })
    }
  }
  function turnOff() {
    runs++
    device?.dispose()
    device = undefined
  }
  function mark() {
    layout.dataset.board = opened ? 'live' : 'rest'
    open.hidden = opened
    live.hidden = !opened
    const there = travel === 1
    open.classList.toggle('settled', there && !opened && progress === 0)
    live.classList.toggle('settled', there && !!scene && opened && progress === 1)
  }
  function slot(node: HTMLElement, hiddenNode = false): Box {
    // Both slots have a place in the layout, also while only one of them is in use.
    const was = node.hidden
    if (hiddenNode) node.hidden = false
    const box = {
      x: node.offsetLeft,
      y: node.offsetTop,
      width: node.offsetWidth,
      height: node.offsetHeight,
    }
    // A hidden caption has no height. The board must not move into its place before the flight.
    if (node === live) captionHeight = caption.offsetHeight
    if (hiddenNode) node.hidden = was
    return box
  }
  function fit(box: Box, size: { width: number; height: number }) {
    return Math.min(box.width / size.width, box.height / size.height)
  }
  function restPose(box: Box): Pose {
    const seconds = reducedMotion ? 0 : idle / 1000
    const swing = 1 - near
    return {
      x: box.x + box.width / 2,
      y: box.y + box.height / 2 + Math.sin(seconds * 0.9) * box.height * 0.008,
      scale: fit(box, REST_SIZE),
      yaw: (REST.yaw + Math.sin(seconds * 0.55) * SWAY) * mix(0.35, 1, swing),
      pitch: (REST.pitch + Math.sin(seconds * 0.8) * 0.035) * mix(0.5, 1, swing),
      roll: REST.roll * swing,
    }
  }
  function livePose(box: Box): Pose {
    const height = box.height - captionHeight
    const width = box.width - NAMES
    const scale = fit({ ...box, width, height }, LIVE_SIZE)
    return {
      x: box.x + width / 2,
      y: box.y + height / 2,
      scale: scale * (1 - springs.sink.at * SINK),
      // The pressed side goes away from the user.
      yaw: LIVE.yaw + springs.x.at * TILT,
      pitch: LIVE.pitch - springs.y.at * TILT,
      roll: LIVE.roll,
    }
  }
  /** Moves the springs and tells if the board still moves from a press. */
  function swing(step: number) {
    const all = Object.values(springs)
    if (reducedMotion) {
      hold = 0
      for (const spring of all) spring.at = spring.speed = 0
      return false
    }
    // Small steps keep the springs stable when frames are slow.
    for (let left = step; left > 0; left -= 4) {
      const ms = Math.min(4, left)
      const down = holding || hold > 0 ? 1 : 0
      hold = Math.max(0, hold - ms)
      const goals = { x: pressed.x * down, y: pressed.y * down, sink: down }
      for (const name of ['x', 'y', 'sink'] as const) {
        const spring = springs[name]
        const force = SPRING ** 2 * (goals[name] - spring.at) - 2 * DAMPING * SPRING * spring.speed
        spring.speed += (force * ms) / 1000
        spring.at += (spring.speed * ms) / 1000
      }
    }
    const goal = holding ? 1 : 0
    const settled =
      !hold &&
      all.every((s) => Math.abs(s.speed) < 0.02) &&
      Math.abs(springs.x.at - pressed.x * goal) < 0.002 &&
      Math.abs(springs.y.at - pressed.y * goal) < 0.002 &&
      Math.abs(springs.sink.at - goal) < 0.002
    if (settled && !holding) for (const spring of all) spring.at = spring.speed = 0
    return !settled
  }
  /** The pose in the playground, and the part of the page that shows it. */
  function homePose(): { pose: Pose; box: Box } {
    const rest = slot(open, open.hidden)
    const end = slot(live, live.hidden)
    if (progress === 0) return { pose: restPose(rest), box: rest }
    if (progress === 1) return { pose: livePose(end), box: end }
    const from = restPose(rest)
    const to = livePose(end)
    const t = ease(progress)
    const pose: Pose = {
      x: mix(from.x, to.x, t),
      y: mix(from.y, to.y, t),
      scale: from.scale * (to.scale / from.scale) ** t,
      // One full turn shows the parts on the back.
      yaw: mix(from.yaw, to.yaw - 2 * Math.PI, t),
      pitch: mix(from.pitch, to.pitch, t) + Math.sin(Math.PI * t) * 0.12,
      roll: mix(from.roll, to.roll, t) - Math.sin(Math.PI * t) * 0.1,
    }
    return { pose, box: { x: 0, y: 0, width: sticky.offsetWidth, height: sticky.offsetHeight } }
  }
  /** On the way between two pages the canvas is as large as the window, so that nothing cuts the board. */
  function onTheWay(to: Pose, step: number): { pose: Pose; box: Box } {
    const { left, top } = (title ?? sticky).getBoundingClientRect()
    if (leaving) {
      origin = { ...leaving, x: leaving.x - left, y: leaving.y - top }
      leaving = undefined
    }
    travel = Math.min(1, travel + step / MOVE_MS)
    const from = origin ?? to
    const t = ease(travel)
    const pose: Pose = {
      x: mix(from.x, to.x, t),
      y: mix(from.y, to.y, t),
      scale: from.scale * (to.scale / from.scale) ** t,
      yaw: mix(from.yaw, to.yaw, t) + Math.sin(Math.PI * t) * 0.45,
      pitch: mix(from.pitch, to.pitch, t) + Math.sin(Math.PI * t) * 0.1,
      roll: mix(from.roll, to.roll, t) - Math.sin(Math.PI * t) * 0.08,
    }
    const { clientWidth: width, clientHeight: height } = document.documentElement
    return { pose, box: { x: -left, y: -top, width, height } }
  }
  function draw(time: number) {
    frame = 0
    if (!scene) return
    const step = last ? Math.min(time - last, 250) : 16
    last = time
    const moving = time - revealed - FADE_MS - PAUSE_MS
    if (revealed && moving > 0) idle += step * ease(Math.min(1, moving / START_MS))
    const target = opened ? 1 : 0
    if (progress !== target) {
      const way = reducedMotion ? 1 : step / FLIGHT_MS
      progress = opened ? Math.min(1, progress + way) : Math.max(0, progress - way)
      if (progress === target) mark()
    }
    const swinging = swing(step)
    const wish = hovered && (!opened || title) ? 1 : 0
    near = reducedMotion ? wish : mix(near, wish, 1 - Math.exp(-step / 140))
    // In the middle of the flight the visitor sees the back of the board.
    const picture = progress < 0.5 ? resting : (running ?? splash)
    if (picture && picture !== front) {
      scene.show(picture)
      front = picture
    }
    const home = title ? undefined : homePose()
    const place = slot(dock)
    let next = home ?? { pose: restPose(place), box: place }
    const wasOnTheWay = travel < 1
    if (wasOnTheWay) next = onTheWay(next.pose, step)
    current = next.pose
    scene.draw(next.pose, next.box, opened && !title)
    if (home && progress === 1) arrange(home.pose, slot(live))
    size(next.box)
    if (travel === 1 && wasOnTheWay) mark()
    if (!revealed) {
      // The first frame is slow, because the graphics card gets all the parts. The fade starts after it.
      if (warm) reveal(time)
      warm = true
      return request()
    }
    if (
      progress !== target ||
      swinging ||
      travel < 1 ||
      ((!opened || title) && !reducedMotion) ||
      Math.abs(near - wish) > 0.01
    )
      request()
    else last = 0
  }
  function reveal(time: number) {
    revealed = time
    surface.classList.add('ready')
    setTimeout(() => outline.svg.remove(), FADE_MS)
  }
  function wait() {
    if (title) return
    if (opened) outline.place('live', livePose(slot(live)))
    else outline.place('rest', restPose(slot(open)))
  }
  function size(box: Box) {
    const next = [box.x, box.y, box.width, box.height].join()
    if (next === shown) return
    shown = next
    Object.assign(surface.style, {
      left: box.x + 'px',
      top: box.y + 'px',
      width: box.width + 'px',
      height: box.height + 'px',
    })
  }
  /** Puts the controls of the page over the controls of the board. */
  function arrange(pose: Pose, box: Box) {
    if (!scene) return
    const at = scene.controls(pose)
    const xs = at.panel.map((p) => p.x)
    const ys = at.panel.map((p) => p.y)
    const [left, top] = [Math.min(...xs), Math.min(...ys)]
    Object.assign(panel.style, {
      left: left - box.x + 'px',
      top: top - box.y + 'px',
      width: Math.max(...xs) - left + 'px',
      height: Math.max(...ys) - top + 'px',
    })
    for (const { key, node } of keys)
      Object.assign(node.style, { left: at[key].x - box.x + 'px', top: at[key].y - box.y + 'px' })
  }
  function request() {
    if (!scene) return wait()
    if (visible && !document.hidden && !frame) frame = requestAnimationFrame(draw)
  }
  function move(next: boolean) {
    if (opened === next) return
    opened = next
    hovered = holding = false
    last = 0
    if (next) turnOn()
    else turnOff()
    if (!scene) progress = next ? 1 : 0
    mark()
    if (next) live.focus({ preventScroll: true })
    else open.focus({ preventScroll: true })
    if (next && sticky.getBoundingClientRect().top < 0)
      sticky.scrollIntoView({ block: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' })
    request()
  }

  /** Remembers where the board is in the window, before the page changes. */
  function leave() {
    const at = (title ?? sticky).getBoundingClientRect()
    // Without a frame since the last change, the pose still belongs to the page before it.
    if (leaving) return
    seen =
      current && revealed && visible && !reducedMotion
        ? { ...current, x: current.x + at.left, y: current.y + at.top }
        : undefined
  }
  /** Puts the board next to the title of a page, or back into the playground. */
  function arrive(next?: HTMLElement) {
    pageTitle = next
    if (layout.dataset.board === 'none') return
    // The motion between the pages is only for people who do not ask for less of it.
    const place = reducedMotion ? undefined : next
    const moved = !title !== !place
    title?.classList.remove('docked')
    title = place
    title?.classList.add('docked')
    hovered = holding = false
    if (title) title.append(dock)
    else dock.remove()
    ;(title ?? sticky).append(surface)
    if (!title) sticky.insertBefore(surface, open)
    // An opening or closing board completes that at once. The way to the page replaces it.
    if (moved) progress = opened ? 1 : 0
    // A page can also draw itself again, for example when a cancelled request goes to its history.
    // Then the board continues on its way.
    if (moved) {
      leaving ??= seen
      travel = leaving ? 0 : 1
    }
    seen = undefined
    views.disconnect()
    views.observe(title ? dock : sticky)
    visible = !next || !!title
    shown = ''
    last = 0
    mark()
    if (!title && !next && openThere) {
      if (opened) live.focus({ preventScroll: true })
      else move(true)
    }
    if (!next) openThere = false
    request()
  }
  function returnHome() {
    openThere = true
    goHome()
  }

  live.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    e.stopPropagation()
    move(false)
  })
  for (const node of [open, dock]) {
    node.addEventListener('pointerenter', () => {
      hovered = true
      request()
    })
    node.addEventListener('pointerleave', () => {
      hovered = false
      request()
    })
  }
  /** The board gives way under a press on its body. The screen and the buttons have their own response. */
  function nudge(e: PointerEvent) {
    if (e.button || !e.isPrimary || !opened || progress !== 1 || reducedMotion) return
    const box = sticky.getBoundingClientRect()
    const at = scene?.hit(e.clientX - box.left, e.clientY - box.top)
    if (!at) return
    pressed = at
    holding = true
    hold = PRESS_MS
    live.setPointerCapture(e.pointerId)
    request()
  }
  live.addEventListener('pointerdown', (e) => {
    if (e.target === live) nudge(e)
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
    live.addEventListener(type, () => {
      if (!holding) return
      holding = false
      request()
    })
  function touch(e: PointerEvent) {
    const box = sticky.getBoundingClientRect()
    const at = scene?.pixel(e.clientX - box.left, e.clientY - box.top)
    if (at) device?.press(at.x, at.y)
    else device?.release()
  }
  panel.addEventListener('pointerdown', (e) => {
    if (e.button || !e.isPrimary) return
    panel.setPointerCapture(e.pointerId)
    touch(e)
  })
  panel.addEventListener('pointermove', (e) => {
    if (panel.hasPointerCapture(e.pointerId)) touch(e)
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
    panel.addEventListener(type, () => device?.release())
  for (const { key, node } of keys) {
    let down = false
    const push = (next: boolean) => {
      if (down === next) return
      down = next
      scene?.push(key, next)
      device?.button(key, next)
      request()
    }
    node.addEventListener('pointerdown', (e) => {
      if (e.button) return
      node.setPointerCapture(e.pointerId)
      push(true)
    })
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur'] as const)
      node.addEventListener(type, () => push(false))
    node.addEventListener('keydown', (e) => {
      if (e.key !== ' ' && e.key !== 'Enter') return
      e.preventDefault()
      push(true)
    })
    node.addEventListener('keyup', (e) => {
      if (e.key === ' ' || e.key === 'Enter') push(false)
    })
  }

  const isDark = () => document.documentElement.dataset.theme === 'dark'
  /** Loads the model, or only its pictures when the user asks for less motion. */
  async function start() {
    const turn = ++starts
    if (!resting) [resting, splash] = await Promise.all([screen('home'), screen('splash')])
    if (turn !== starts) return
    const next = el(reducedMotion ? 'div' : 'canvas', 'board-surface')
    next.setAttribute('aria-hidden', 'true')
    let made: Renderer
    if (next instanceof HTMLCanvasElement) {
      const { boardScene } = await import('./scene.ts')
      made = await boardScene(next)
      next.addEventListener('webglcontextlost', () => {
        if (surface === next) fail()
      })
    } else made = await flatBoard(next, isDark())
    if (turn !== starts) return made.dispose()
    scene?.dispose()
    scene = made
    surface.replaceWith(next)
    surface = next
    shown = ''
    revealed = 0
    warm = false
    scene.theme(isDark())
    front = undefined
    mark()
    request()
  }
  function begin() {
    reducedMotion = motion.matches
    if (!reducedMotion && !canDraw()) return fail()
    if (reducedMotion) {
      travel = 1
      seen = leaving = undefined
    }
    mark()
    if (pageTitle) arrive(pageTitle)
    const turn = starts + 1
    start().catch(() => {
      if (turn === starts) fail()
    })
  }
  mark()
  if (!reducedMotion && !canDraw()) fail()
  const sizes = new ResizeObserver(request)
  sizes.observe(sticky)
  sizes.observe(caption)
  const views = new IntersectionObserver((entries) => {
    const entry = entries.findLast((e) => e.target === (title ? dock : sticky))
    if (!entry) return
    visible = entry.isIntersecting
    if (visible) last = 0
    request()
  })
  views.observe(sticky)
  document.addEventListener('visibilitychange', request)
  new MutationObserver(() => {
    scene?.theme(isDark())
    request()
  }).observe(document.documentElement, { attributeFilter: ['data-theme'] })
  const load = () => {
    begin()
    if (opened && layout.dataset.board !== 'none') turnOn()
    motion.addEventListener('change', begin)
  }
  if (document.readyState === 'complete') load()
  else window.addEventListener('load', load, { once: true })
  return { layout, leave, arrive }
}
