// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { expect, type Page, test } from '@playwright/test'
import { BOOTLOADER, flasher } from './flasher.ts'

const opener = (page: Page) => page.getByRole('button', { name: 'Click to open the emulator', exact: true })
const live = (page: Page) => page.getByRole('group', { name: 'RS-Key display', exact: true })
const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()
const hooks = (page: Page) => page.evaluate(() => Object.getOwnPropertyNames(navigator.credentials))
const ready = (page: Page) =>
  page.locator('.board-surface.ready').waitFor({ state: 'attached', timeout: 20000 })

test('the emulator loads after a click and gives the requests back after closing', async ({ page }) => {
  const { seen } = await flasher(page)
  const files: string[] = []
  page.on('request', (request) => {
    const name = /(emulator|rsk_emu|bootrom)/.exec(new URL(request.url()).pathname)?.[0]
    if (name) files.push(name)
  })
  const session = await page.context().newCDPSession(page)
  await session.send('WebAuthn.enable')
  await session.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'usb',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  await page.goto('/')
  await ready(page)
  expect([files, seen, page.workers().length, await hooks(page)]).toEqual([[], [], 0, []])
  await opener(page).click()
  await expect(live(page).getByText(BOOTLOADER)).toBeVisible({ timeout: 20000 })
  await expect(live(page).getByText('v0.5.1', { exact: true })).toBeVisible()
  await expect(live(page).getByText(/^Real RS-Key firmware, emulated in your browser/)).toBeVisible()
  expect(seen).toEqual(['/api/releases', '/api/assets/0'])
  expect((await hooks(page)).sort()).toEqual(['create', 'get'])
  // The key in the browser would answer at once. This one has no firmware, so the request waits.
  await click(page, 'Create passkey')
  await expect(page.getByText('Approve the request on the RS-Key display.')).toBeVisible()
  await page.waitForTimeout(500)
  await expect(page.getByText('Credential created', { exact: true })).toHaveCount(0)
  await click(page, 'Cancel')
  await expect(page.getByRole('button', { name: 'Start over', exact: true })).toBeVisible()
  await expect(page.getByText('Approve the request on the RS-Key display.')).toBeHidden()
  // Closing also ends a request that still waits.
  await click(page, 'Create passkey')
  await live(page).getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.getByText(/the emulator was closed/)).toBeVisible()
  expect(await hooks(page)).toEqual([])
  await expect.poll(() => page.workers().length).toBe(0)
  await click(page, 'Create passkey')
  await expect(page.getByText('Credential created', { exact: true })).toBeVisible()
})

test('a link from the flasher opens the emulator with its build', async ({ page }) => {
  const { seen } = await flasher(page)
  await page.goto('/?release=v0.5.0')
  await expect(live(page).getByText(BOOTLOADER)).toBeVisible({ timeout: 20000 })
  await expect(live(page).getByText('v0.5.0', { exact: true })).toBeVisible()
  await page.goto('/?preview=49474697139:1')
  await expect(live(page).getByText('build 49474697139', { exact: true })).toBeVisible()
  await expect.poll(() => seen.at(-1)).toBe('/api/previews/49474697139%3A1')
  await page.goto('/?release=v0.4.2')
  await expect(live(page).getByText('The emulator needs v0.4.11 or later.')).toBeVisible()
  expect(await hooks(page)).toEqual([])
  await page.goto('/?release=%3Cb%3Ev0.5.0')
  await expect(opener(page)).toBeVisible()
  await expect(live(page)).toBeHidden()
})

test('a preview link on a fresh board downloads the selected image from the flasher', async ({ page }) => {
  const { seen } = await flasher(page)
  await page.goto('/?preview=49474697139%3A1')
  await expect(live(page).getByText(BOOTLOADER)).toBeVisible({ timeout: 20000 })
  expect(seen).toEqual(['/api/previews/49474697139%3A1', '/api/preview-assets/9'])
})

test('the emulator recovers from a failed download and keeps the firmware', async ({ page }) => {
  const { seen, state } = await flasher(page)
  state.down = true
  await page.goto('/')
  await ready(page)
  await opener(page).click()
  const retry = live(page).getByRole('button', { name: 'Retry', exact: true })
  await expect(retry).toBeVisible({ timeout: 20000 })
  expect(await hooks(page)).toEqual([])
  state.down = false
  await retry.click()
  await expect(live(page).getByText(BOOTLOADER)).toBeVisible({ timeout: 20000 })
  await expect(retry).toBeHidden()
  // Another tab must not write to the same flash.
  const other = await page.context().newPage()
  await other.goto('/?release=v0.5.0')
  await expect(live(other).getByText('The emulator is open in another tab.')).toBeVisible({
    timeout: 20000,
  })
  await other.close()
  await live(page).getByRole('button', { name: 'Close', exact: true }).click()
  // The next visit starts without a network.
  state.down = true
  seen.length = 0
  await page.reload()
  await ready(page)
  await opener(page).click()
  await expect(live(page).getByText(BOOTLOADER)).toBeVisible({ timeout: 20000 })
  expect(seen).toEqual(['/api/releases'])
  await live(page).getByRole('button', { name: 'Close', exact: true }).click()
  // Clearing the local data also removes the key and its firmware.
  await page.locator('details.credentials > summary').click()
  page.once('dialog', (dialog) => dialog.accept())
  await click(page, 'Clear local data')
  const names = () => page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))
  await expect.poll(names).not.toContain('rsk-emu')
})

// LIVE_FIRMWARE=1 npx playwright test emulator -g released
test('the released firmware creates a passkey and signs in', async ({ page }) => {
  test.skip(!process.env.LIVE_FIRMWARE, 'Downloads the latest release')
  test.setTimeout(100000)
  await page.goto('/')
  await ready(page)
  await opener(page).click()
  const status = live(page).getByRole('status')
  await expect(status).toHaveText('Passkey requests go here.', { timeout: 60000 })
  const touch = async (x: number, y: number) => {
    const box = await live(page).getByRole('img').boundingBox()
    if (!box) throw Error('Missing box')
    await page.mouse.move(box.x + (box.width * x) / 240, box.y + (box.height * y) / 320)
    await page.mouse.down()
  }
  await page.waitForTimeout(800)
  await touch(120, 272)
  await page.waitForTimeout(150)
  await page.mouse.up()
  // A short click on the power button turns the panel off, and the next one turns it on.
  const dark = () =>
    page.locator('.board-surface > canvas').evaluate((node) => {
      const { width, height } = node as HTMLCanvasElement
      const context = (node as HTMLCanvasElement).getContext('2d')
      return !context?.getImageData(0, 0, width, height).data.some((value, i) => i % 4 < 3 && value > 20)
    })
  await page.waitForTimeout(1000)
  for (const off of [true, false]) {
    await click(page, 'BAT_PWR')
    await expect.poll(dark, { timeout: 5000 }).toBe(off)
  }
  for (const [name, outcome] of [
    ['Create passkey', 'Credential created'],
    ['Authenticate', 'Signature verified'],
  ]) {
    await expect(status).toHaveText('Passkey requests go here.')
    await page.waitForTimeout(1000)
    await click(page, name)
    await expect(status).toHaveText('Answer on the display.', { timeout: 20000 })
    const exchange = page.locator('.pending details').first()
    await exchange.locator('summary').first().click()
    await expect(exchange).toContainText(
      name === 'Authenticate' ? 'getAssertion 0x02 →' : 'makeCredential 0x01 →',
    )
    await exchange.locator('summary').first().click()
    await page.waitForTimeout(1000)
    await touch(170, 272)
    await expect(page.getByText(outcome, { exact: true })).toBeVisible({ timeout: 30000 })
    await page.mouse.up()
  }
  await click(page, 'Open inspector')
  await page.getByRole('tab', { name: 'Learn' }).click()
  await page.getByRole('button', { name: /Follow the emulator exchange/ }).click()
  await click(page, 'Inspect CTAP messages')
  await expect(page.getByText(/^CTAP exchange/)).toBeVisible()
  await page.getByRole('radio', { name: /getAssertion 0x02 ← 0x00/ }).check()
  await expect(page.getByRole('radiogroup', { name: /getAssertion 0x02 ← 0x00 format/ })).toBeVisible()
  await page.locator('.events input').nth(1).check()
  await expect(page.getByRole('radio', { name: /makeCredential 0x01 ← 0x00/ })).toBeAttached()
})
