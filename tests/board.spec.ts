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

// The WebGL tests share CPU rendering with SwiftShader on the Pages runner.
test.describe.configure({ mode: 'default' })

test.beforeEach(async ({ page }) => {
  await flasher(page)
})

test('the display opens, answers buttons, and gives the focus back', async ({ page }) => {
  const problems: string[] = []
  page.on('pageerror', (err) => problems.push(err.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push(msg.text())
  })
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
  await page.emulateMedia({ reducedMotion: 'no-preference' })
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

test('the idle board follows motion changes in the playground and inspector', async ({ page }) => {
  test.setTimeout(60000)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  const model = page.locator('canvas.board-surface.ready')
  const picture = page.locator('div.board-surface.ready > img:visible')
  await model.waitFor({ state: 'attached', timeout: 20000 })
  await rest(page).focus()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(picture).toBeVisible()
  await expect(rest(page)).toBeFocused()
  await page.goto('/#inspector')
  await expect(page.getByRole('heading', { name: 'Inspector', exact: true })).toBeVisible()
  const dock = page.locator('.board-dock')
  await expect(dock).toHaveCount(0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(dock).toBeVisible()
  await expect(model).toBeVisible({ timeout: 20000 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(dock).toHaveCount(0)
  await expect(page.locator('.board-surface')).toHaveCount(0)
  await page.goto('/#playground')
  await expect(picture).toBeVisible()
  await expect(rest(page)).toBeVisible()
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

test('the open menu covers the board on small screens', async ({ page }) => {
  await page.goto('/')
  await ready(page)
  const menu = page.getByRole('button', { name: 'Menu', exact: true })
  // The picture of the board lets clicks through, so the test finds what is in front of each link.
  const covered = () =>
    page.evaluate(() => {
      for (const node of document.querySelectorAll<HTMLElement>('.board-surface, .board-surface *'))
        node.style.pointerEvents = 'auto'
      const nav = document.getElementById('navigation') as HTMLElement
      return [...nav.querySelectorAll('a')].flatMap((link) => {
        const { left, right, top, height } = link.getBoundingClientRect()
        return [0.05, 0.25, 0.5, 0.75, 0.95]
          .map((part) => document.elementFromPoint(left + (right - left) * part, top + height / 2))
          .filter((node) => !nav.contains(node))
          .map((node) => link.textContent + ' under ' + node?.className)
      })
    })
  for (const opened of [false, true]) {
    if (opened) await rest(page).click()
    for (const [width, height] of [
      [320, 700],
      [390, 844],
      [800, 900],
      [960, 800],
    ]) {
      await page.setViewportSize({ width, height })
      await menu.click()
      await expect(page.getByRole('link', { name: 'Compatibility', exact: true })).toBeVisible()
      expect(await covered(), `${width} ${opened}`).toEqual([])
      await menu.click()
    }
  }
  await menu.click()
  await page.getByRole('link', { name: 'Inspector', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Inspector', exact: true })).toBeVisible()
})

test('the playground stays complete without WebGL', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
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

test('reduced motion keeps the board in the playground', async ({ page }) => {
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
