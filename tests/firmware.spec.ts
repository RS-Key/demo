// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { flasher } from './flasher.ts'
import { suites } from '../src/composite.ts'

const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()
async function start(page: Page) {
  const board = page.getByRole('group', { name: 'RS-Key display' })
  const status = board.getByRole('status')
  const touch = async (x: number, y: number) => {
    const img = board.getByRole('img')
    await img.scrollIntoViewIfNeeded()
    const box = await img.boundingBox()
    if (!box) throw Error('Missing screen')
    await page.mouse.move(box.x + (box.width * x) / 240, box.y + (box.height * y) / 320)
    await page.mouse.down()
  }
  await page.goto('/')
  await page.locator('.board-surface.ready').waitFor({ state: 'attached' })
  await click(page, 'Click to open the emulator')
  await expect(status).toHaveText('Passkey requests go here.', { timeout: 60000 })
  await page.waitForTimeout(1000)
  await touch(120, 272)
  await page.waitForTimeout(200)
  await page.mouse.up()
  return async (kind: 'Registration' | 'Authentication', fields: Record<string, unknown>) => {
    const create = kind === 'Registration'
    await click(page, 'Advanced settings')
    const editor = page.getByRole('region', { name: kind + ' settings' })
    const raw = editor.getByLabel('Request JSON')
    if (!(await raw.isVisible())) await editor.getByRole('button', { name: 'Edit JSON' }).click()
    await raw.fill(JSON.stringify({ ...JSON.parse(await raw.inputValue()), ...fields }))
    await click(page, 'Advanced settings')
    await expect(status).toHaveText('Passkey requests go here.')
    await page.waitForTimeout(900)
    await click(page, create ? 'Create passkey' : 'Authenticate')
    await expect(status).toHaveText('Answer on the display.', { timeout: 25000 })
    await expect(page.locator('.waiting')).toContainText(create ? 'makeCredential' : 'getAssertion')
    await page.waitForTimeout(1000)
    await touch(170, 272)
    try {
      await expect(page.locator('.outcome h2')).toHaveText(
        create ? 'Credential created' : 'Signature verified',
        { timeout: 45000 },
      )
    } finally {
      await page.mouse.up()
    }
  }
}

test('draft composite credentials verify both packed self-attestation and assertions', async ({ page }) => {
  const file = process.env.COMPOSITE_UF2
  test.skip(!file, 'Supply a display UF2 with composite-pqc and pqc-self-attestation')
  if (!file) return
  test.setTimeout(300000)
  await flasher(page, await readFile(file))
  const run = await start(page)
  for (const s of suites) {
    await test.step(s.name, async () => {
      await run('Registration', {
        attestation: 'direct',
        pubKeyCredParams: [{ type: 'public-key', alg: s.id }],
      })
      await expect(page.locator('.outcome')).toContainText(s.name)
      await expect(page.locator('.outcome .checks')).toContainText('Packed self-attestation')
      await run('Authentication', {})
      await expect(page.locator('.outcome')).toContainText(s.name)
      await click(page, 'Start over')
    })
  }
})

test('the released board evaluates PRF and persists both blob extensions', async ({ page }) => {
  test.skip(!process.env.LIVE_FIRMWARE, 'Downloads the latest release')
  test.setTimeout(180000)
  const run = await start(page)
  const prf = { eval: { first: 'AQ', second: 'Ag' } }
  await run('Registration', {
    extensions: { credProps: true, prf, credBlob: 'Ym9i', largeBlob: { support: 'required' } },
  })
  await run('Authentication', { extensions: { prf, getCredBlob: true, largeBlob: { write: 'dGVzdA' } } })
  await run('Authentication', { extensions: { prf, getCredBlob: true, largeBlob: { read: true } } })
  await click(page, 'Open inspector')
  const download = async () => {
    page.once('dialog', (d) => d.accept())
    const event = page.waitForEvent('download')
    await click(page, 'Export')
    await click(page, 'Export full operation')
    const data = JSON.parse(await readFile(await (await event).path(), 'utf8'))
    expect(data.emulator).toMatch(/^v/)
    expect(data.ctap[0].command).toBe(4)
    for (const entry of data.ctap) if (entry.command !== 4) expect(entry.bytes).toBeUndefined()
    const ext = data.response.clientExtensionResults
    expect(ext.prf.results).toBe('[hidden]')
    return ext
  }
  const read = await download()
  expect(read.getCredBlob).toBe('Ym9i')
  expect(read.largeBlob.blob).toBe('dGVzdA')
  await page.getByRole('tab', { name: 'Extensions' }).click()
  await click(page, 'Reveal PRF output')
  const output = page.locator('.prf-output pre')
  const visible = JSON.parse(await output.innerText())
  expect(visible.first.length).toBe(43)
  expect(visible.second.length).toBe(43)
  expect(visible.first !== visible.second).toBeTruthy()
  await page.locator('.events input').nth(1).click()
  await expect(page.getByText('Reveal PRF output')).toHaveCount(0)
  expect((await download()).largeBlob.written).toBe(true)
  await page.locator('.events input').nth(2).click()
  const reg = await download()
  expect(reg.prf.enabled).toBe(true)
  expect(reg.credBlob).toBe(true)
  expect(reg.largeBlob.supported).toBe(true)
})
