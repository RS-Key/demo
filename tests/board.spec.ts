// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { expect, type Page, test } from '@playwright/test'
import { BOOTLOADER, flasher } from './flasher.ts'

const rest = (page: Page) => page.getByRole('button', { name: 'Click to open the emulator', exact: true })
const live = (page: Page) => page.getByRole('group', { name: 'RS-Key display', exact: true })
const screen = (page: Page) => live(page).getByRole('img', { name: /^Screen: / })
const ready = (page: Page) =>
  page.locator('.board-surface.ready').waitFor({ state: 'attached', timeout: 20000 })
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

test.beforeEach(async ({ page }) => {
  await flasher(page)
})

test('the display opens, answers buttons, and gives the focus back', async ({ page }) => {
  const problems: string[] = []
  page.on('pageerror', (err) => problems.push(err.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push(msg.text())
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await ready(page)
  await rest(page).focus()
  await page.keyboard.press('Enter')
  await expect(live(page)).toBeFocused()
  const status = live(page).getByRole('status')
  await expect(status).toHaveText(BOOTLOADER, { timeout: 20000 })
  const box = await screen(page).boundingBox()
  expect(box?.width).toBeGreaterThan(240)
  await status.evaluate((node) => {
    const seen = new MutationObserver(() => node.setAttribute('data-seen', node.textContent ?? ''))
    seen.observe(node, { childList: true, characterData: true, subtree: true })
  })
  await live(page).getByRole('button', { name: 'RESET', exact: true }).focus()
  await page.keyboard.press('Space')
  await expect(status).toHaveAttribute('data-seen', /./)
  await expect(status).toHaveText(BOOTLOADER)
  await page.keyboard.press('Escape')
  await expect(rest(page)).toBeFocused()
  await expect(live(page)).toBeHidden()
  await rest(page).click()
  await live(page).getByRole('button', { name: 'Close', exact: true }).click()
  await expect(rest(page)).toBeFocused()
  expect(problems).toEqual([])
})

test('the board moves under a press on its body and comes back', async ({ page }) => {
  test.setTimeout(60000)
  await page.goto('/?release=v0.5.0')
  const home = screen(page)
  await expect(home).toBeVisible({ timeout: 20000 })
  const place = () => home.evaluate((node) => node.getAttribute('style'))
  const before = await place()
  const box = await home.boundingBox()
  if (!box) throw Error('Missing box')
  const body = [box.x + box.width * 0.3, box.y + box.height * 1.06] as const
  await page.mouse.move(...body)
  await page.mouse.down()
  await expect.poll(place).not.toBe(before)
  await page.mouse.up()
  await expect.poll(place, { timeout: 20000 }).toBe(before)
  // A short click also moves the board.
  await home.evaluate((node) => {
    const seen = new MutationObserver(() => node.setAttribute('data-moved', ''))
    seen.observe(node, { attributeFilter: ['style'] })
  })
  await page.mouse.click(...body)
  await expect(home).toHaveAttribute('data-moved', '')
  await expect.poll(place, { timeout: 20000 }).toBe(before)
  await expect(home).toBeVisible()
})

test('reduced motion shows pictures and never loads the model', async ({ page }) => {
  const loaded: string[] = []
  page.on('request', (request) => loaded.push(new URL(request.url()).pathname))
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' })
  await page.goto('/')
  await ready(page)
  const shown = page.locator('.board-surface > img:visible')
  await expect(shown).toHaveAttribute('src', 'assets/board/rest-light.webp')
  await rest(page).click()
  await expect(shown).toHaveAttribute('src', 'assets/board/live-light.webp')
  await expect(screen(page)).toBeVisible()
  // The screen of the picture and the area for touches are in the same place.
  const picture = await page.locator('.board-surface > canvas').boundingBox()
  const touch = await screen(page).boundingBox()
  if (!picture || !touch) throw Error('Missing box')
  for (const side of ['x', 'y', 'width', 'height'] as const)
    expect(Math.abs(picture[side] - touch[side]), side).toBeLessThan(1)
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark'
  })
  await expect(shown).toHaveAttribute('src', 'assets/board/live-dark.webp')
  expect(loaded.filter((path) => path.includes('scene-'))).toEqual([])
  // The setting can change while the page is open. The emulator keeps running.
  await expect(live(page).getByText(BOOTLOADER)).toBeVisible({ timeout: 20000 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.locator('canvas.board-surface.ready').waitFor({ state: 'attached', timeout: 20000 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.locator('div.board-surface.ready').waitFor({ state: 'attached' })
  await expect(live(page).getByText(BOOTLOADER)).toBeVisible()
  expect(loaded.filter((path) => path.includes('emulator.worker'))).toHaveLength(1)
})

test('an outline holds the place of the board until its model is ready', async ({ page }) => {
  let go = () => {}
  const wait = new Promise<void>((resolve) => {
    go = resolve
  })
  await page.route('**/assets/board/*.webp', async (route) => {
    await wait
    await route.continue()
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const outline = page.locator('.board-outline')
  await expect(outline).toBeVisible()
  const inside = async (slot: ReturnType<typeof rest>) => {
    const line = await outline.locator('path').first().boundingBox()
    const box = await slot.boundingBox()
    if (!line || !box) throw Error('Missing box')
    expect(line.width).toBeGreaterThan(box.width * 0.6)
    expect(line.x).toBeGreaterThanOrEqual(box.x)
    expect(line.x + line.width).toBeLessThanOrEqual(box.x + box.width)
    expect(line.y).toBeGreaterThanOrEqual(box.y)
    expect(line.y + line.height).toBeLessThanOrEqual(box.y + box.height)
  }
  await inside(rest(page))
  await rest(page).click()
  await inside(live(page))
  go()
  await expect(screen(page)).toBeVisible({ timeout: 20000 })
  await expect(outline).toHaveCount(0)
})

test('a phone shows the open board and the first form together', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/?release=v0.5.0')
  await expect(screen(page)).toBeInViewport({ ratio: 1, timeout: 20000 })
  await expect(page.getByRole('button', { name: 'Create passkey', exact: true })).toBeInViewport({
    ratio: 1,
  })
})

test('the playground stays complete without WebGL', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      type: string,
      ...rest: unknown[]
    ) {
      return type.startsWith('webgl') ? null : Reflect.apply(original, this, [type, ...rest])
    } as typeof original
  })
  await page.goto('/?release=v0.5.0')
  await expect(page.getByRole('button', { name: 'Create passkey', exact: true })).toBeVisible()
  await expect(page.locator('.board-stage')).toBeHidden()
  const forms = await page.locator('.playground').boundingBox()
  expect(forms?.width).toBeGreaterThan(1000)
})

test('the display and the forms fit at each width', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await ready(page)
  const sizes = [
    [320, 700],
    [390, 844],
    [800, 900],
    [801, 900],
    [1024, 768],
    [1280, 720],
    [1440, 900],
  ]
  for (const opened of [false, true]) {
    if (opened) await rest(page).click()
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height })
      expect(await overflow(page), `${width} ${opened}`).toBeLessThanOrEqual(0)
      const forms = await page.locator('.play-steps').boundingBox()
      const board = await (opened ? live(page) : rest(page)).boundingBox()
      if (!forms || !board) throw Error('Missing box')
      const apart = forms.x + forms.width <= board.x + 0.5 || board.y + board.height <= forms.y + 0.5
      expect(apart, `${width} ${opened} ${JSON.stringify({ forms, board })}`).toBe(true)
      expect(board.x + board.width).toBeLessThanOrEqual(width)
    }
  }
})

interface Shot {
  board: number[]
  edges: number[]
  middle: number
}
async function clock(page: Page) {
  // The page gets its time from the test, so that a slow renderer shows the same frames.
  await page.addInitScript(() => {
    let now = 0
    let id = 0
    let queue = new Map<number, FrameRequestCallback>()
    window.requestAnimationFrame = (callback) => {
      queue.set(++id, callback)
      return id
    }
    window.cancelAnimationFrame = (old) => queue.delete(old)
    const probe = document.createElement('canvas')
    const step = (ms: number) => {
      now += ms
      // A board without motion draws only on request, and its canvas is empty after each frame.
      document.dispatchEvent(new Event('visibilitychange'))
      const run = [...queue.values()]
      queue = new Map()
      for (const callback of run) callback(now)
      const canvas = document.querySelector<HTMLCanvasElement>('canvas.board-surface')
      // The canvas comes with its model.
      if (!canvas) return { board: [], edges: [], middle: 0 }
      const { width, height } = canvas
      probe.width = width
      probe.height = height
      const context = probe.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D
      context.drawImage(canvas, 0, 0)
      const strongest = (...area: [number, number, number, number]) => {
        const { data } = context.getImageData(...area)
        let most = 0
        for (let i = 3; i < data.length; i += 4) most = Math.max(most, data[i])
        return most
      }
      // The body of the board without its shadow, in the window.
      const { data } = context.getImageData(0, 0, width, height)
      const at = canvas.getBoundingClientRect()
      const sides = { left: width, top: height, right: 0, bottom: 0 }
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++)
          if (data[(y * width + x) * 4 + 3] > 220) {
            sides.left = Math.min(sides.left, x)
            sides.right = Math.max(sides.right, x)
            sides.top = Math.min(sides.top, y)
            sides.bottom = Math.max(sides.bottom, y)
          }
      return {
        board: [sides.left + at.x, sides.top + at.y, sides.right + at.x, sides.bottom + at.y],
        edges: [
          strongest(0, 0, width, 1),
          strongest(0, height - 1, width, 1),
          strongest(0, 0, 1, height),
          strongest(width - 1, 0, 1, height),
        ],
        middle: strongest(0, 0, width, height),
      }
    }
    Object.assign(window, { step })
  })
  return (ms: number) =>
    page.evaluate((time) => (window as unknown as { step(ms: number): Shot }).step(time), ms)
}
for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [390, 844],
])
  test(`no frame of the flight cuts the board at ${width}`, async ({ page }) => {
    test.setTimeout(60000)
    const step = await clock(page)
    await page.setViewportSize({ width, height })
    await page.goto('/')
    // The canvas gets its size in one frame and the picture for that size in the next one.
    await expect.poll(async () => (await step(16)).middle, { timeout: 20000 }).toBe(255)
    // While the outline fades out, the board stays in the same pose.
    await step(16)
    await expect(page.locator('canvas.ready')).toHaveCount(1)
    const check = async (name: string, ms: number) => {
      const { edges, middle } = await step(ms)
      expect(middle, `${width} ${name}`).toBe(255)
      expect(Math.max(...edges), `${width} ${name} ${edges}`).toBeLessThanOrEqual(6)
    }
    for (let i = 0; i < 8; i++) await check('rest ' + i, 250)
    await rest(page).click()
    for (let i = 0; i < 14; i++) await check('open ' + i, 90)
    await expect(live(page).getByRole('button', { name: 'Close', exact: true })).toBeVisible()
    await live(page).getByRole('button', { name: 'Close', exact: true }).click()
    const hint = page.locator('.board-hint')
    for (let i = 0; i < 14; i++) {
      if (i < 12) await expect(hint, `${width} close ${i}`).toHaveCSS('opacity', '0')
      await check('close ' + i, 90)
    }
    await expect(hint).toHaveCSS('opacity', '1')
  })

const apart = (a: number[], b: number[]) => Math.max(...a.map((n, i) => Math.abs(n - b[i])))
for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test(`the board flies to the title of another page and back at ${width}`, async ({ page }) => {
    test.setTimeout(60000)
    const step = await clock(page)
    await page.setViewportSize({ width, height })
    await page.goto('/')
    await expect.poll(async () => (await step(16)).middle, { timeout: 20000 }).toBe(255)
    await step(16)
    const go = async (name: string) => {
      await page.evaluate((to) => {
        location.hash = to
      }, name.toLowerCase())
      await expect(page.getByRole('heading', { name, exact: true, level: 1 })).toBeVisible()
    }
    const fly = async (name: string, before: Shot) => {
      await go(name)
      let last = await step(16)
      expect(apart(last.board, before.board), `start ${name} ${before.board} ${last.board}`).toBeLessThan(6)
      for (let i = 0; i < 12; i++) {
        last = await step(80)
        expect(last.middle, name + i).toBe(255)
        expect(Math.max(...last.edges), name + i).toBeLessThanOrEqual(6)
        expect(await overflow(page), name + i).toBeLessThanOrEqual(0)
      }
      return last
    }
    const docked = async (shot: Shot) => {
      const box = await page.locator('.board-dock').boundingBox()
      if (!box) throw Error('Missing box')
      expect(shot.board[0]).toBeGreaterThanOrEqual(box.x)
      expect(shot.board[1]).toBeGreaterThanOrEqual(box.y)
      expect(shot.board[2]).toBeLessThanOrEqual(box.x + box.width)
      expect(shot.board[3]).toBeLessThanOrEqual(box.y + box.height)
    }
    const inspector = await fly('Inspector', await step(16))
    await docked(inspector)
    // Between two pages with a title the board stays.
    await go('Compatibility')
    await docked(await step(16))
    await fly('Playground', await step(16))
    await expect(rest(page)).toBeVisible()
    // The open board also comes back to its place.
    await rest(page).click()
    for (let i = 0; i < 14; i++) await step(90)
    await expect(live(page).getByText(BOOTLOADER)).toBeVisible({ timeout: 20000 })
    const opened = await step(16)
    await docked(await fly('Inspector', opened))
    const back = await fly('Playground', await step(16))
    // Leaving cancels a request. Its entry in the history draws the page again during the flight.
    await page.getByRole('button', { name: 'Create passkey', exact: true }).click()
    const asked = await step(16)
    await go('Inspector')
    await expect(page.getByText('Cancelled').first()).toBeVisible()
    expect(apart((await step(16)).board, asked.board)).toBeLessThan(6)
    const half = await step(200)
    expect(half.board[3] - half.board[1]).toBeGreaterThan((asked.board[3] - asked.board[1]) / 2)
    for (let i = 0; i < 12; i++) await step(80)
    await docked(await step(16))
    await fly('Playground', await step(16))
    expect(apart(back.board, opened.board)).toBeLessThan(2)
    await expect(live(page).getByRole('button', { name: 'Close', exact: true })).toBeVisible()
    // A closing board starts from its place, although its caption is hidden at once.
    await live(page).getByRole('button', { name: 'Close', exact: true }).click()
    expect(apart((await step(16)).board, back.board)).toBeLessThan(3)
    for (let i = 0; i < 14; i++) await step(90)
    // The small board opens the emulator in the playground.
    await fly('Inspector', await step(16))
    await page.locator('.board-dock').click()
    for (let i = 0; i < 16; i++) await step(90)
    await expect(live(page)).toBeFocused()
  })

test('reduced motion keeps the board in the playground', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await ready(page)
  await page.goto('/#inspector')
  await expect(page.getByRole('heading', { name: 'Inspector', exact: true })).toBeVisible()
  await expect(page.locator('.board-dock')).toHaveCount(0)
  await expect(page.locator('.board-surface')).toHaveCount(0)
  await page.goto('/#playground')
  await expect(rest(page)).toBeVisible()
  await expect(page.locator('.board-surface > img:visible')).toHaveCount(1)
})
