// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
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
  await page.getByText('Verification checks').click()
  await expect(page.getByText('Signature', { exact: true })).toBeVisible()
  await page.getByText(/^Authenticator data ·/).click()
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
  await page.getByText('Verification checks').click()
  const fmt = await page.getByText(/Attestation statement ·/).textContent()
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
  await page
    .locator('summary')
    .filter({ hasText: /^Extensions$/ })
    .click()
  await expect(page.locator('dd span').filter({ hasText: /"written": true/ })).toBeVisible()
  await nav(page, 'Playground')
  await choose(page, 'Large blob', 'read', auth(page))
  await auth(page).getByLabel('Request PRF', { exact: true }).check()
  await auth(page).getByRole('button', { name: 'Generate input' }).click()
  await click(page, 'Authenticate')
  await expect(page.getByText('Signature verified')).toBeVisible()
  await click(page, 'Open inspector')
  await expect(page.getByRole('heading', { name: 'Inspector', exact: true })).toBeVisible()
  await page
    .locator('summary')
    .filter({ hasText: /^Extensions$/ })
    .click()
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
  await session.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId, enabled: true })
  await click(page, 'Create passkey')
  await expect(page.getByText('Credential created', { exact: true })).toBeVisible()
  await click(page, 'Open inspector')
  await expect(page.getByRole('heading', { name: 'Inspector', exact: true })).toBeVisible()
  await page.getByText('Raw request', { exact: true }).click()
  const raw = page.locator('details[open] pre').first()
  await expect(raw).toContainText('"authenticatorAttachment": "cross-platform"')
  await expect(raw).toContainText('"userVerification": "required"')
  await page.getByRole('radio', { name: /Registration.*Cancelled/ }).check()
  await expect(page.getByRole('heading', { name: 'Operation cancelled' })).toBeVisible()
  await expect(page.getByText(/AbortError/)).toBeVisible()
  await expect(page.getByText('Raw response')).toHaveCount(0)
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
  await page.getByText('Raw request', { exact: true }).click()
  const raw = page.locator('details[open] pre').first()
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
  await page.getByText('Raw request', { exact: true }).click()
  await page.getByText(/^clientDataJSON ·/).click()
  const hex = page
    .getByRole('radiogroup', { name: 'clientDataJSON format' })
    .getByRole('radio', { name: 'Hex' })
  await hex.check()
  const data = page.locator('details[open]').filter({ hasText: 'clientDataJSON' }).locator('pre')
  await expect(data).toContainText('000000')
  const assertion = await data.innerText()
  await create.check()
  await expect(page.getByRole('heading', { name: 'Credential created' })).toBeVisible()
  await expect(page.getByText('webauthn.create')).toBeVisible()
  await expect(page.locator('details[open] pre').first()).toContainText('"pubKeyCredParams"')
  await expect(hex).toBeChecked()
  await expect(data).toContainText('000000')
  await expect(data).not.toHaveText(assertion)
  await create.press('ArrowUp')
  await expect(login).toBeChecked()
  await expect(login).toBeFocused()
  await expect(data).toHaveText(assertion)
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
