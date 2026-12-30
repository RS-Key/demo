// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { BOOTLOADER, flasher } from './flasher.ts'
async function key(page: Page, automatic = true) {
  const session = await page.context().newCDPSession(page)
  await session.send('WebAuthn.enable')
  const { authenticatorId } = await session.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      ctap2Version: 'ctap2_1',
      transport: 'usb',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: automatic,
      hasLargeBlob: true,
      hasPrf: true,
    },
  })
  return { session, authenticatorId }
}
const click = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).click()
const tab = (p: Page, name: string) => p.getByRole('tab', { name, exact: true }).click()
const nav = (p: Page, name: string) => p.getByRole('navigation').getByText(name, { exact: true }).click()
const reg = (page: Page) => page.getByRole('region', { name: 'Registration settings' })
const auth = (page: Page) => page.getByRole('region', { name: 'Authentication settings' })
const library = (page: Page) => page.locator('details.credentials')
const expandLibrary = async (page: Page) => {
  const summary = library(page).locator(':scope > summary')
  if ((await library(page).getAttribute('open')) === null) await summary.click()
}
const choose = async (page: Page, name: string, value: string, panel = reg(page)) => {
  await panel.getByRole('combobox', { name, exact: true }).click()
  await page.getByRole('option', { name: value, exact: true }).click()
}
const download = async (p: Page, name: string) => {
  const next = p.waitForEvent('download')
  await click(p, name)
  return JSON.parse(await readFile(await (await next).path(), 'utf8'))
}
test('the tab offers a local fallback for browsers without SVG icons', async ({ page, request }) => {
  await page.goto('/')
  await expect(page).toHaveTitle('WebAuthn Playground · RS-Key')
  for (const type of ['image/x-icon', 'image/svg+xml']) {
    const icon = page.locator(`link[rel="icon"][type="${type}"]`)
    const href = await icon.evaluate((link: HTMLLinkElement) => link.href)
    expect(new URL(href).origin).toBe(new URL(page.url()).origin)
    const response = await request.get(href)
    expect(response.ok()).toBe(true)
    expect(response.headers()['content-type']).toContain(type)
  }
})
test('playground, verified assertion, inspector and redacted report', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  await key(page)
  await page.goto('/')
  await page.getByLabel('Username', { exact: true }).fill('alex')
  await click(page, 'Create passkey')
  await expect(page.getByText('Credential created', { exact: true })).toBeVisible()
  await click(page, 'Authenticate')
  await expect(page.getByText('Signature verified', { exact: true })).toBeVisible()
  await click(page, 'Open inspector')
  await expect(page.getByRole('heading', { name: 'Inspector', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Verification checks' })).toBeVisible()
  await expect(page.getByText('Signature', { exact: true })).toBeVisible()
  await tab(page, 'Raw')
  await choose(page, 'Data field', 'Authenticator data', page.getByRole('tabpanel'))
  await expect(page.getByText('RP ID hash').last()).toBeVisible()
  await nav(page, 'Compatibility')
  const report = await download(page, 'Export diagnostic report')
  expect(report.operations.map((x: { result: string }) => x.result)).toEqual(['Verified', 'Registered'])
  expect(JSON.stringify(report)).not.toContain('alex')
  expect(report.environment.localVerification['ES256 (-7)']).toBe('Web Crypto')
  expect(errors).toEqual([])
})
test('resident credential, storage roundtrip and selected credential', async ({ page }) => {
  await key(page)
  await page.goto('/#registration')
  await choose(page, 'Preset', 'Passwordless authentication')
  await click(page, 'Create passkey')
  await expect(page.getByText('Credential created')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('navigation').getByRole('link')).toHaveText([
    'Playground',
    'Inspector',
    'Compatibility',
  ])
  await click(page, 'Authenticate')
  await expect(page.getByText('Signature verified')).toBeVisible()
  await expandLibrary(page)
  const file = await download(page, 'Export all')
  expect(file.records).toHaveLength(1)
  page.on('dialog', (d) => d.accept())
  await click(page, 'Remove')
  await expect(page.getByText('No saved credentials')).toBeVisible()
  await page.locator('input[type=file]').setInputFiles({
    name: 'keys.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  })
  await click(page, 'Use for sign-in')
  await expect(page.getByRole('combobox', { name: 'Saved passkey' })).toContainText(
    file.records[0].id.slice(0, 12),
  )
  await click(page, 'Authenticate')
  await expect(page.getByText('Signature verified')).toBeVisible()
  await expandLibrary(page)
  await click(page, 'Clear local data')
  await expect(page.getByText('No saved credentials')).toBeVisible()
})
test('cancellation and timeout return control to the user', async ({ page }) => {
  await key(page, false)
  await page.goto('/#registration')
  await click(page, 'Create passkey')
  await click(page, 'Cancel')
  await expect(page.getByText(/AbortError/)).toBeVisible()
  await reg(page).getByText('Challenge, timeout and hints').click()
  await reg(page).getByLabel('Timeout', { exact: true }).fill('1000')
  await click(page, 'Create passkey')
  await expect(page.getByText(/TimeoutError|NotAllowedError/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create passkey' })).toBeEnabled()
})
test('the bar of a pending request moves nothing on the page', async ({ page }) => {
  await key(page, false)
  for (const [width, height] of [
    [320, 700],
    [390, 844],
    [800, 900],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height })
    await page.goto('/')
    const title = page.getByRole('heading', { name: 'Playground', exact: true })
    const before = await title.boundingBox()
    await click(page, 'Create passkey')
    const bar = page.locator('.pending')
    await expect(bar).toBeInViewport({ ratio: 1 })
    expect(await title.boundingBox(), String(width)).toEqual(before)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await click(page, 'Cancel')
    await expect(bar).toHaveCount(0)
  }
})
test('the board keeps the firmware splash through download and startup', async ({ page }) => {
  await flasher(page)
  let resume!: () => void
  const pause = new Promise<void>((resolve) => {
    resume = resolve
  })
  await page.context().route('https://flash.rskey.dev/api/releases', async (route) => {
    await pause
    await route.fallback()
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await page.locator('.board-surface.ready').waitFor({ state: 'attached' })
  await page.locator('.board-rest').click()
  // First lit frame of the v0.5.2 display firmware, before the board scales it.
  const splash = '2935ee914b48fc35e7bd678d91a81966c867ebc97c3afe4bfa2b97ae21cbd078'
  const screen = () =>
    page.locator('.board-surface > canvas').evaluate(async (panel: HTMLCanvasElement) => {
      const canvas = new OffscreenCanvas(240, 320)
      const context = canvas.getContext('2d')
      if (!context) throw Error('Missing canvas context')
      context.imageSmoothingEnabled = false
      context.drawImage(panel, 0, 0, 240, 320)
      const pixels = context.getImageData(0, 0, 240, 320).data
      const hash = await crypto.subtle.digest('SHA-256', pixels)
      return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
    })
  const download = page.getByRole('progressbar', { name: 'Firmware download' })
  try {
    await expect(page.getByText('Downloading firmware…')).toBeVisible()
    await expect(download).toBeVisible()
    await expect.poll(screen).toBe(splash)
  } finally {
    resume()
  }
  await expect(page.getByText(BOOTLOADER)).toBeVisible({ timeout: 20000 })
  await expect(page.getByText('v0.5.1', { exact: true })).toBeVisible()
  await expect(download).toBeHidden()
  expect(await screen()).toBe(splash)
})
test('the bar of a pending request does not cover the open board', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // The request waits for the user, and the board must not answer it.
  await page.addInitScript(() => {
    navigator.credentials.create = () => new Promise(() => {})
  })
  for (const width of [801, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/')
    await page.locator('.board-surface.ready').waitFor({ state: 'attached' })
    await page.locator('.board-rest').click()
    await click(page, 'Create passkey')
    const bar = await page.locator('.pending').boundingBox()
    const board = await page.locator('.board-live').boundingBox()
    if (!bar || !board) throw Error('Missing box')
    expect(bar.x, String(width)).toBeGreaterThanOrEqual(0)
    expect(bar.x + bar.width, String(width)).toBeLessThanOrEqual(board.x)
  }
})
test('the header follows hash navigation, history and reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/#inspector')
  const active = page.locator('#navigation a[aria-current="page"]')
  await expect(active).toHaveText('Inspector')
  await expect(active.locator('.nav-line')).toBeVisible()
  await active.press('Tab')
  await page.keyboard.press('Enter')
  await expect(active).toHaveText('Compatibility')
  await expect(active.locator('.nav-line')).toBeVisible()
  expect(await active.locator('.nav-line').evaluate((line) => line.getAnimations().length)).toBe(0)
  await page.goBack()
  await expect(active).toHaveText('Inspector')
})

test('mobile menu, theme, editor and page widths', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Create passkey' })).toBeInViewport()
  await expect(page.getByRole('button', { name: 'Authenticate' })).toBeInViewport()
  await expect(page.locator('figure, img[src*="board"]:not(.board-surface img)')).toHaveCount(0)
  await click(page, 'Switch to dark theme')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await click(page, 'Menu')
  await nav(page, 'Playground')
  await click(page, 'Advanced settings')
  await reg(page).getByRole('button', { name: 'Edit JSON' }).click()
  await reg(page).getByLabel('Request JSON').fill('{')
  await click(page, 'Create passkey')
  await expect(page.locator('.error')).toBeVisible()
  for (const pageName of ['playground', 'inspector', 'compatibility']) {
    await page.goto('/#' + pageName)
    await expect(page.locator('nav [aria-current]')).toHaveAttribute('href', '#' + pageName)
    for (const width of [320, 390, 800, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        pageName + width,
      ).toBe(true)
    }
  }
})

test('direct attestation is parsed without a trust claim', async ({ page }) => {
  await key(page)
  await page.goto('/#registration')
  await choose(page, 'Preset', 'Attestation testing')
  await click(page, 'Create passkey')
  await expect(page.getByText('Credential created')).toBeVisible()
  await click(page, 'Open inspector')
  await expect(page.getByRole('heading', { name: 'Inspector', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Verification checks' })).toBeVisible()
  await tab(page, 'Cryptography')
  const fmt = await page.getByText(/Attestation statement ·/).textContent()
  await tab(page, 'Overview')
  expect(fmt).toMatch(/packed|none/)
  if (fmt?.endsWith('packed')) {
    await expect(page.getByText('Attestation signature', { exact: true }).locator('..')).toContainText(
      'Passed',
    )
    await expect(page.getByText('Attestation trust', { exact: true }).locator('..')).toContainText(
      'Not evaluated',
    )
  }
})
test('raw request, challenge reuse prevention and invalid archive', async ({ page }) => {
  await key(page)
  await page.goto('/#registration')
  await reg(page).getByRole('button', { name: 'Edit JSON' }).click()
  const area = reg(page).getByLabel('Request JSON')
  const original = await area.inputValue()
  await click(page, 'Create passkey')
  await expect(page.getByText('Credential created')).toBeVisible()
  await area.fill(original)
  await click(page, 'Create passkey')
  await expect(page.getByText(/Challenge already used/)).toBeVisible()
  await expandLibrary(page)
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{}') })
  await expect(page.getByText(/Expected a v1 playground/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Remove' })).toHaveCount(1)
})
test('PRF and largeBlob with the virtual key', async ({ page }) => {
  await key(page)
  await page.goto('/#registration')
  await choose(page, 'Discoverable credential', 'required')
  await reg(page).getByText('Extensions', { exact: true }).click()
  await choose(page, 'Large blob', 'required')
  await reg(page).getByLabel('Request PRF', { exact: true }).check()
  await click(page, 'Create passkey')
  await expect(page.getByText('Credential created')).toBeVisible()
  await auth(page).getByText('Extensions', { exact: true }).click()
  await choose(page, 'Large blob', 'write', auth(page))
  await auth(page).getByLabel('Large blob data', { exact: true }).fill('dGVzdA')
  await click(page, 'Authenticate')
  await expect(page.getByText('Signature verified')).toBeVisible()
  await click(page, 'Open inspector')
  await expect(page.getByRole('heading', { name: 'Inspector', exact: true })).toBeVisible()
  await tab(page, 'Extensions')
  await expect(page.locator('dd span').filter({ hasText: /"written": true/ })).toBeVisible()
  await nav(page, 'Playground')
  await choose(page, 'Large blob', 'read', auth(page))
  await auth(page).getByLabel('Request PRF', { exact: true }).check()
  await auth(page).getByRole('button', { name: 'Generate input' }).click()
  await click(page, 'Authenticate')
  await expect(page.getByText('Signature verified')).toBeVisible()
  await click(page, 'Open inspector')
  await expect(page.getByRole('heading', { name: 'Inspector', exact: true })).toBeVisible()
  await tab(page, 'Extensions')
  await expect(page.locator('dd span').filter({ hasText: /"blob": "dGVzdA"/ })).toBeVisible()
  await click(page, 'Reveal PRF output')
  const secret = JSON.parse(
    await page.locator('pre').filter({ hasText: '"first"' }).last().innerText(),
  ).first
  expect(secret.length).toBeGreaterThan(32)
  const events = page.getByRole('radiogroup', { name: 'Session history' }).getByRole('radio')
  await events.last().check()
  await expect(page.getByText(secret, { exact: false })).toHaveCount(0)
  await events.first().check()
  await expect(page.getByRole('button', { name: 'Reveal PRF output' })).toBeVisible()
  await expect(page.getByText(secret, { exact: false })).toHaveCount(0)
  await nav(page, 'Compatibility')
  const report = await download(page, 'Export diagnostic report')
  expect(JSON.stringify(report)).not.toContain(secret)
})

test('a browser response with an invalid signature never signs in or updates the record', async ({
  page,
}) => {
  const { session, authenticatorId } = await key(page)
  await page.goto('/')
  await click(page, 'Create passkey')
  await expect(page.getByText('Credential created', { exact: true })).toBeVisible()
  await session.send('WebAuthn.setResponseOverrideBits', { authenticatorId, isBogusSignature: true })
  await click(page, 'Authenticate')
  await expect(
    page.locator('.check').filter({ hasText: 'Signature' }).filter({ hasText: 'Failed' }),
  ).toHaveCount(1)
  await expect(page.getByRole('heading', { name: 'Verification failed' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Authenticate', exact: true })).toBeEnabled()
  await expandLibrary(page)
  const file = await download(page, 'Export all')
  expect(file.records[0].lastUsed).toBeNull()
  await click(page, 'Open inspector')
  await expect(page.locator('.check-notice')).toHaveAttribute('data-tone', 'error')
})

test('playground keeps both steps in place, selects the new passkey and remembers saved keys', async ({
  page,
}) => {
  await key(page)
  await page.goto('/#demo')
  const create = page.getByRole('button', { name: 'Create passkey' })
  const auth = page.getByRole('button', { name: 'Authenticate', exact: true })
  const passkey = page.getByRole('combobox', { name: 'Saved passkey' })
  const name = page.getByLabel('Username', { exact: true })
  await expect(auth).toBeDisabled()
  await expect(name).toHaveValue(/^demo-/)
  await name.fill('marie')
  await create.click()
  await expect(auth).toBeEnabled()
  await expect(create).toBeVisible()
  await expect(passkey).toContainText('marie')
  const first = await passkey.innerText()
  await auth.click()
  await expect(page.getByText('Signature verified', { exact: true })).toBeVisible()
  await click(page, 'Start over')
  await expect(name).not.toHaveValue('marie')
  await name.fill('beth')
  await create.click()
  await expect(passkey).toContainText('beth')
  await page.reload()
  await expect(passkey).toContainText('beth')
  await passkey.click()
  await page.getByRole('option', { name: first }).click()
  await auth.click()
  await expect(page.getByText('Signature verified', { exact: true })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('marie')
  await expect(page).toHaveURL(/#playground$/)
})
test('playground settings affect native requests, cancellation preserves the form', async ({ page }) => {
  const { session, authenticatorId } = await key(page, false)
  await page.goto('/')
  await click(page, 'Advanced settings')
  await choose(page, 'Authenticator type', 'Security key or phone')
  await choose(page, 'User verification', 'required')
  await page.getByLabel('Username', { exact: true }).fill('lea')
  await click(page, 'Create passkey')
  await click(page, 'Cancel')
  await expect(page.getByText(/AbortError/)).toBeVisible()
  await expect(page.getByLabel('Username', { exact: true })).toHaveValue('lea')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('.outcome .error')).toHaveCSS('background-color', 'rgb(255, 247, 221)')
  await session.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId, enabled: true })
  await click(page, 'Create passkey')
  await expect(page.getByText('Credential created', { exact: true })).toBeVisible()
  await click(page, 'Open inspector')
  await expect(page.getByRole('heading', { name: 'Inspector', exact: true })).toBeVisible()
  await tab(page, 'Raw')
  const raw = page.getByRole('tabpanel').locator('pre')
  await expect(raw).toContainText('"authenticatorAttachment": "cross-platform"')
  await expect(raw).toContainText('"userVerification": "required"')
  await page.getByRole('radio', { name: /Registration.*Cancelled/ }).check()
  await expect(page.getByRole('heading', { name: 'Operation cancelled' })).toBeVisible()
  await page.getByRole('combobox', { name: 'Data field' }).click()
  await expect(page.getByRole('option', { name: 'Raw response' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await tab(page, 'Overview')
  await expect(page.getByText(/AbortError/)).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Cryptography' })).toHaveCount(0)
})

test('mobile playground uses a discoverable credential and keeps the result in view', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 })
  await key(page)
  await page.goto('/')
  await click(page, 'Advanced settings')
  await choose(page, 'Discoverable credential', 'required')
  await click(page, 'Create passkey')
  const login = page.getByRole('button', { name: 'Authenticate', exact: true })
  await expect(login).toBeFocused()
  await expect(login).toBeInViewport()
  await expect(page.getByText('Credential created', { exact: true })).toBeInViewport()
  await page.getByRole('combobox', { name: 'Saved passkey' }).click()
  await page.getByRole('option', { name: 'Let my device choose' }).click()
  await login.click()
  await expect(page.getByText('Signature verified', { exact: true })).toBeInViewport()
  await click(page, 'Open inspector')
  await expect(page.getByRole('heading', { name: 'Inspector', exact: true })).toBeVisible()
  await tab(page, 'Raw')
  const raw = page.getByRole('tabpanel').locator('pre')
  await expect(raw).toContainText('challenge')
  await expect(raw).not.toContainText('allowCredentials')
})

test('a second click closes the same dropdown after a choice', async ({ page }) => {
  await page.goto('/')
  await click(page, 'Advanced settings')
  const picker = page.getByRole('combobox', { name: 'Authenticator type' })
  const open = page.locator('select:open, [role=combobox][aria-expanded=true]')
  await picker.click()
  await page.getByRole('option', { name: 'Security key or phone' }).click()
  await expect(picker).toHaveText('Security key or phone')
  await expect(open).toHaveCount(0)
  await picker.click()
  await expect(open).toHaveCount(1)
  await picker.click()
  await expect(open).toHaveCount(0)
})

test('a dropdown stays inside a short viewport and scrolls to the last option', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 300 })
  await page.goto('/#playground')
  await click(page, 'Advanced settings')
  const picker = reg(page).getByRole('combobox', { name: 'Authenticator type' })
  await picker.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await picker.press('Space')
  const list = page.getByRole('listbox')
  await expect(list).toBeInViewport({ ratio: 1 })
  await picker.press('End')
  await expect(list.getByRole('option').last()).toBeInViewport({ ratio: 1 })
  await picker.press('Escape')
  await expect(picker).toBeFocused()
})

test('dropdowns handle keyboard, repeat choices and outside clicks without resetting the form', async ({
  page,
}) => {
  await page.goto('/#playground')
  await click(page, 'Advanced settings')
  const picker = reg(page).getByRole('combobox', { name: 'Authenticator type' })
  const list = page.getByRole('listbox')
  await picker.focus()
  await picker.press('Space')
  await picker.press('ArrowDown')
  await picker.press('Enter')
  await expect(picker).toHaveText('Security key or phone')
  await expect(list).toHaveCount(0)
  await picker.press('Enter')
  await picker.press('End')
  await picker.press('Escape')
  await expect(picker).toHaveText('Security key or phone')
  await expect(list).toHaveCount(0)
  await picker.click()
  await page.getByRole('option', { name: 'Security key or phone' }).click()
  await expect(list).toHaveCount(0)
  await picker.click()
  await auth(page).getByRole('combobox', { name: 'User verification' }).click()
  await expect(list).toHaveCount(1)
  await page.getByRole('heading', { name: 'Playground', exact: true }).click()
  await expect(list).toHaveCount(0)
  await expect(reg(page)).toBeVisible()
})
test('independent request settings and JSON survive navigation to Inspector', async ({ page }) => {
  await page.goto('/#authentication')
  await choose(page, 'User verification', 'required')
  await choose(page, 'User verification', 'discouraged', auth(page))
  for (const pane of [reg(page), auth(page)]) {
    await pane.getByRole('button', { name: 'Edit JSON' }).click()
  }
  const create = reg(page).getByLabel('Request JSON')
  const get = auth(page).getByLabel('Request JSON')
  expect(JSON.parse(await create.inputValue()).authenticatorSelection.userVerification).toBe('required')
  expect(JSON.parse(await get.inputValue()).userVerification).toBe('discouraged')
  const changed = { ...JSON.parse(await get.inputValue()), timeout: 31000 }
  await get.fill(JSON.stringify(changed))
  await nav(page, 'Inspector')
  await expect(page.getByRole('heading', { name: 'Inspector', exact: true })).toBeVisible()
  await nav(page, 'Playground')
  await expect(get).toHaveValue(JSON.stringify(changed))
  await click(page, 'Advanced settings')
  await expect(page.getByText('Using custom JSON')).toHaveCount(2)
  await page.goto('/#credentials')
  await expect(library(page)).toHaveAttribute('open', '')
  await expect(page.getByRole('button', { name: 'Import JSON' })).toBeVisible()
})

test('opening settings keeps the action buttons visible', async ({ page }) => {
  await page.goto('/#playground')
  for (const [width, height] of [
    [1280, 720],
    [375, 700],
  ]) {
    await page.setViewportSize({ width, height })
    await page.reload()
    await click(page, 'Advanced settings')
    await expect(page.getByRole('button', { name: 'Create passkey' })).toBeInViewport({
      ratio: 1,
      timeout: 1200,
    })
    await expect(page.getByRole('button', { name: 'Authenticate', exact: true })).toBeInViewport({
      ratio: 1,
      timeout: 1200,
    })
    await expect(reg(page).getByRole('heading')).toBeInViewport({ ratio: 1 })
  }
})

test('Inspector compares events in place and keeps the selected data format', async ({ page }) => {
  await key(page)
  await page.goto('/')
  await click(page, 'Create passkey')
  await expect(page.getByText('Credential created', { exact: true })).toBeVisible()
  await click(page, 'Authenticate')
  await expect(page.getByText('Signature verified', { exact: true })).toBeVisible()
  await click(page, 'Open inspector')

  const history = page.getByRole('radiogroup', { name: 'Session history' })
  const login = history.getByRole('radio', { name: /Authentication.*Verified/ })
  const create = history.getByRole('radio', { name: /Registration.*Registered/ })
  await expect(history.getByRole('radio')).toHaveCount(2)
  await expect(login).toBeChecked()
  await tab(page, 'Raw')
  await expect(page.getByRole('tabpanel').locator('pre')).toContainText('challenge')
  await choose(page, 'Data field', 'clientDataJSON', page.getByRole('tabpanel'))
  const hex = page
    .getByRole('radiogroup', { name: 'clientDataJSON format' })
    .getByRole('radio', { name: 'Hex' })
  await hex.check()
  const data = page.getByRole('tabpanel').locator('pre')
  await expect(data).toContainText('000000')
  const assertion = await data.innerText()
  await create.check()
  await expect(page.getByRole('heading', { name: 'Credential created' })).toBeVisible()
  await expect(page.getByText('webauthn.create')).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Data field' })).toContainText('clientDataJSON')
  await expect(hex).toBeChecked()
  await expect(data).toContainText('000000')
  await expect(data).not.toHaveText(assertion)
  await create.press('ArrowUp')
  await expect(login).toBeChecked()
  await expect(login).toBeFocused()
  await expect(data).toHaveText(assertion)
  await choose(page, 'Data field', 'Raw request', page.getByRole('tabpanel'))
  await create.check()
  await expect(data).toContainText('"pubKeyCredParams"')
  await login.check()
  await expect(page.getByText('webauthn.get')).toBeVisible()

  await create.check()
  await nav(page, 'Playground')
  await nav(page, 'Inspector')
  await expect(create).toBeChecked()
  await nav(page, 'Playground')
  await click(page, 'Authenticate')
  await expect(page.getByText('Signature verified', { exact: true })).toBeVisible()
  await nav(page, 'Inspector')
  await expect(history.getByRole('radio')).toHaveCount(3)
  await expect(login.first()).toBeChecked()

  for (const width of [1440, 1151, 1024, 800, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await create.check()
    await expect(page.getByText('webauthn.create')).toBeVisible()
    await login.first().check()
    await expect(page.getByText('webauthn.get')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
  await page.reload()
  await expect(page.getByText('No operations yet')).toBeVisible()
})

test('settings link is local and inert, exports contain disposable options', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/#registration')
  await reg(page).getByRole('button', { name: 'Edit JSON' }).click()
  const editor = reg(page).getByLabel('Request JSON')
  const raw = JSON.parse(await editor.inputValue())
  raw.user.name = 'never-in-a-link'
  raw.pubKeyCredParams = [{ type: 'public-key', alg: -54 }]
  await editor.fill(JSON.stringify(raw))
  await reg(page).getByText('Request preview').click()
  await click(page, 'Copy settings link')
  const url = await page.evaluate(() => navigator.clipboard.readText())
  expect(url).toContain('/#settings-v1.')
  const data = Buffer.from(url.split('.')[url.split('.').length - 1], 'base64url').toString()
  expect(data).not.toContain('never-in-a-link')
  expect(data).not.toContain(raw.user.id)
  const download = page.waitForEvent('download')
  await click(page, 'Export Playwright')
  const script = await readFile(await (await download).path(), 'utf8')
  expect(script).toContain('WebAuthn.addVirtualAuthenticator')
  expect(script).not.toContain(raw.challenge)
  await page.goto(url)
  await expect(editor).not.toHaveValue(JSON.stringify(raw))
  const loaded = JSON.parse(await editor.inputValue())
  expect(loaded.pubKeyCredParams).toEqual(raw.pubKeyCredParams)
  expect(loaded.challenge).not.toBe(raw.challenge)
  expect(loaded.user.id).not.toBe(raw.user.id)
  const notice = page.locator('#notice')
  await expect(notice).toHaveAttribute('data-tone', 'info')
  await expect(page.locator('.pending')).toHaveCount(0)
  await page.goto('/#settings-v1.bad')
  await expect(notice).toContainText('Invalid settings link')
  await expect(notice).toHaveAttribute('data-tone', 'error')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(notice.locator('svg')).toBeVisible()
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(notice.locator('svg')).toBeHidden()
  await expect(editor).toHaveValue(JSON.stringify(loaded, null, 2))
})

async function widths(page: Page) {
  for (const theme of ['dark', 'light']) {
    await page.locator('html').evaluate((html, theme) => {
      html.dataset.theme = theme
    }, theme)
    for (const width of [320, 390, 800, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        theme + ' ' + width,
      ).toBeLessThanOrEqual(width)
    }
  }
}
test('import is read-only, compares with history and stays out of diagnostic export', async ({ page }) => {
  await key(page)
  await page.goto('/')
  await click(page, 'Create passkey')
  await expect(page.getByText('Credential created')).toBeVisible()
  await click(page, 'Open inspector')
  const exported = page.waitForEvent('download')
  page.once('dialog', (d) => d.accept())
  await click(page, 'Export')
  await click(page, 'Export full operation')
  const original = JSON.parse(await readFile(await (await exported).path(), 'utf8'))
  const panel = page.getByRole('button', { name: 'Import', exact: true })
  await expect(page.locator('.tool > .title')).toHaveCSS('border-bottom-width', '1px')
  await expect(page.locator('.tool > details')).toHaveCount(0)
  await panel.click()
  const raw = page.getByLabel('Response JSON')
  await raw.fill('{"type":"public-key"}')
  await click(page, 'Decode response')
  await expect(page.locator('.error')).toContainText('PublicKeyCredential')
  await raw.fill(JSON.stringify(original.response))
  await click(page, 'Decode response')
  await expect(page.getByText('Imported response · read only')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toHaveCount(0)
  await expect(page.getByRole('tab', { name: 'Request & response' })).toHaveCount(0)
  await tab(page, 'Learn')
  await expect(page.getByText(/no original request/)).toBeVisible()
  await click(page, 'Compare')
  await expect(page.locator('.comparison')).toContainText('Imported')
  await expect(page.locator('.comparison')).toContainText('Registered')
  await page.keyboard.press('Escape')
  await tab(page, 'Cryptography')
  await page.getByText('AAGUID Explorer').click()
  await expect(page.getByLabel('Model or AAGUID')).toHaveValue(/^[a-f0-9-]{36}$/)
  await widths(page)
  await page.goto('/#compatibility')
  const diag = page.waitForEvent('download')
  await click(page, 'Export diagnostic report')
  const report = JSON.parse(await readFile(await (await diag).path(), 'utf8'))
  expect(report.operations).toHaveLength(1)
  await page.goto('/#credentials')
  await expect(page.locator('.credentials > summary')).toContainText('(1)')
})

test('Explorer searches locally, supports keyboard and Related Origins', async ({ page }) => {
  const requests: string[] = []
  page.on('request', (req) => {
    if (req.url().startsWith('https:')) requests.push(req.url())
  })
  await page.goto('/#compatibility')
  const summary = page.getByText('AAGUID Explorer')
  await summary.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  const box = page.getByLabel('Model or AAGUID')
  await expect(box).toBeFocused()
  expect(await box.evaluate((n) => getComputedStyle(n).outlineStyle)).not.toBe('none')
  await box.fill('token2')
  await expect(page.locator('.model').first()).toBeVisible()
  await box.fill('eabb46cce24180bfae9e96fa6d2975cf')
  await expect(page.locator('.model')).toContainText('TOKEN2 PIN Plus')
  await expect(page.getByText('1 matching model', { exact: true })).toBeVisible()
  await box.fill('rs-key')
  await expect(page.locator('.model')).toContainText('2479c7bf')
  await page.getByText('Open signed FIDO MDS').click()
  await page.getByText('Related Origins', { exact: true }).click()
  await click(page, 'Check origin')
  await expect(page.getByText('Origin matched').locator('..')).toContainText('Yes')
  await widths(page)
  expect(requests).toEqual([])
})

test('signed metadata loads separately from the display catalog', async ({ page }) => {
  const dir = process.env.MDS_DIR
  test.skip(!dir, 'Supply an up-to-date signed BLOB and two issuer CRLs')
  await page.goto('/#compatibility')
  await page.getByText('AAGUID Explorer').click()
  await page.getByLabel('Model or AAGUID').fill('eabb46cce24180bfae9e96fa6d2975cf')
  await page.getByText('Open signed FIDO MDS').click()
  await page
    .getByLabel('MDS files')
    .setInputFiles(['mds.jwt', 'leaf.crl', 'root.crl'].map((n) => dir + '/' + n))
  await click(page, 'Verify metadata')
  await expect(page.getByText('Signature and revocation lists checked.')).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.model')).toContainText('FIDO_CERTIFIED_L2')
  await widths(page)
  await click(page, 'Clear signed metadata')
  await expect(page.locator('.model')).not.toContainText('FIDO_CERTIFIED_L2')
})

test('browser signals require a verified account and explicit confirmation', async ({ page }) => {
  await page.addInitScript(() => {
    for (const method of [
      'signalUnknownCredential',
      'signalAllAcceptedCredentials',
      'signalCurrentUserDetails',
    ]) {
      Object.defineProperty(PublicKeyCredential, method, {
        value: async (data: unknown) => localStorage.setItem('test-' + method, JSON.stringify(data)),
      })
    }
  })
  await key(page)
  await page.goto('/')
  await click(page, 'Create passkey')
  await expect(page.getByText('Credential created')).toBeVisible()
  await click(page, 'Authenticate')
  await expect(page.getByText('Signature verified')).toBeVisible()
  await page.goto('/#compatibility')
  await page.getByText('WebAuthn Signal API').click()
  await widths(page)
  const dismissed = page.waitForEvent('dialog').then((d) => d.dismiss())
  await click(page, 'signalUnknownCredential')
  await dismissed
  const sent = (method: string) =>
    page.evaluate((name) => JSON.parse(localStorage.getItem('test-' + name) ?? 'null'), method)
  expect(await sent('signalUnknownCredential')).toBeNull()
  for (const method of [
    'signalUnknownCredential',
    'signalAllAcceptedCredentials',
    'signalCurrentUserDetails',
  ]) {
    const accepted = page.waitForEvent('dialog').then((d) => d.accept())
    await click(page, method)
    await accepted
    await expect.poll(() => sent(method)).toMatchObject({ rpId: 'localhost' })
  }
  expect((await sent('signalAllAcceptedCredentials')).allAcceptedCredentialIds).toEqual([
    (await sent('signalUnknownCredential')).credentialId,
  ])
  expect((await sent('signalCurrentUserDetails')).userId).toBe(
    (await sent('signalAllAcceptedCredentials')).userId,
  )
})

test('Learn follows the selected response, links to its fields and keeps context', async ({ page }) => {
  const external: string[] = []
  page.on('request', (req) => {
    if (req.url().startsWith('https:')) external.push(req.url())
  })
  await key(page)
  await page.goto('/#registration')
  const info = reg(page).getByRole('button', { name: 'About User verification (UV)' })
  await info.press('Enter')
  const pop = page.getByRole('dialog')
  await expect(pop).toHaveAccessibleName('User verification (UV)')
  await expect(pop.getByRole('link', { name: 'MDN' })).toHaveAttribute('href', /\/Authenticator_data$/)
  await expect(pop.getByRole('link', { name: 'W3C specification' })).toHaveAttribute(
    'href',
    /#user-verification$/,
  )
  for (const a of await pop.locator('a').all()) {
    await expect(a).toHaveAttribute('rel', 'noopener noreferrer')
    await expect(a).toHaveAttribute('target', '_blank')
  }
  await page.keyboard.press('Escape')
  await expect(info).toBeFocused()
  await click(page, 'Create passkey')
  await click(page, 'Learn')
  const learnTab = page.getByRole('tab', { name: 'Learn' })
  await expect(learnTab).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('tab', { name: 'CTAP' })).toHaveCount(0)
  const data = page.locator('.guide-content dd')
  const challenge = await data.first().innerText()
  expect(challenge.length).toBeGreaterThan(30)
  await expect(data).toHaveText([challenge, challenge])
  await click(page, 'Next')
  await click(page, 'See the request JSON')
  await expect(page.getByRole('tabpanel').locator('pre')).toContainText(challenge)
  await tab(page, 'Learn')
  await expect(page.getByText('Step 2 of 5')).toBeVisible()
  await click(page, 'Next')
  await click(page, 'Next')
  await click(page, 'Inspect the public key')
  await expect(page.getByRole('heading', { name: /COSE public key/ })).toBeVisible()
  await tab(page, 'Learn')
  await click(page, 'Next')
  await click(page, 'Finish')
  const first = page.getByRole('tab', { name: 'Overview' })
  await expect(first).toBeFocused()
  await first.press('ArrowLeft')
  await expect(learnTab).toBeFocused()
  await learnTab.press('Home')
  await first.press('ArrowRight')
  await expect(page.getByRole('tab', { name: 'Request & response' })).toBeFocused()
  await tab(page, 'Overview')
  await click(page, 'About User verification (UV)')
  await expect(pop).toContainText('UV is set')
  await widths(page)
  await click(page, 'Close')
  await nav(page, 'Playground')
  await click(page, 'Authenticate')
  await click(page, 'Learn')
  await expect(page.getByRole('button', { name: /Read the signature/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Find the public key/ })).toHaveCount(0)
  await widths(page)
  expect(external).toEqual([])
})

test('Inspector file selection handles drops, removal and the JSON size limit', async ({ page }) => {
  await page.goto('/#inspector')
  await click(page, 'Import')
  const panel = page.getByRole('dialog')
  await expect(panel).toHaveAccessibleName('Import WebAuthn response')
  const files = panel.getByLabel('Response file', { exact: true })
  const zone = panel.locator('.drop-zone')
  await zone.evaluate((n) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['{}'], '<demo>.json', { type: 'application/json' }))
    n.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
  })
  await expect(panel.locator('.file-list')).toContainText('<demo>.json')
  await expect(panel.locator('.file-list demo')).toHaveCount(0)
  await click(page, 'Remove <demo>.json')
  await expect(panel.getByRole('button', { name: 'Choose file' })).toBeFocused()
  await expect(panel.locator('.file-list')).toBeEmpty()
  await files.setInputFiles({
    name: 'large.json',
    mimeType: 'application/json',
    buffer: Buffer.alloc(2 * 1024 * 1024 + 1),
  })
  await click(page, 'Decode response')
  await expect(panel.getByRole('alert')).toContainText('exceeds 2 MiB')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeFocused()
  await expect(page.getByText('No operations yet')).toBeVisible()
  await page.goto('/#compatibility')
  await page.getByText('AAGUID Explorer').click()
  await page.getByText('Open signed FIDO MDS').click()
  const upload = page.getByLabel('MDS files', { exact: true })
  const file = (name: string) => ({
    name,
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('test'),
  })
  await upload.setInputFiles([file('metadata.jwt'), file('a.crl')])
  await upload.setInputFiles(file('b.crl'))
  await expect(page.locator('.file-list > div')).toHaveCount(3)
  await click(page, 'Remove a.crl')
  await expect(page.getByText('2 of 3 selected')).toBeVisible()
  await click(page, 'Verify metadata')
  await expect(page.getByText(/Select the BLOB and both DER CRLs/)).toBeVisible()
  await widths(page)
})
