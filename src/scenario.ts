// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { b64, bytes, check, object, random, text, utf, type Dict } from './bytes.ts'
import { creation, request, type RequestInfo } from './request.ts'
import { actions, button, copy, download, note, el } from './ui.ts'

const prefix = 'settings-v1.'
const formats = ['none', 'packed', 'apple', 'fido-u2f', 'android-key', 'android-safetynet', 'tpm']

// Only copy validated policy fields. Credential lists, accounts, salts and blobs are private.
export function fragment(req: RequestInfo) {
  const { kind, raw, offered, timeout, uv, mediation } = req
  const { authenticatorSelection: s, extensions: x, hints, attestationFormats } = raw
  const extensions: Dict = {}
  if (object(x)) {
    for (const k of [
      'credProps',
      'enforceCredentialProtectionPolicy',
      'credentialProtectionPolicy',
      'minPinLength',
      'hmacCreateSecret',
      'getCredBlob',
    ]) {
      if (k in x) extensions[k] = x[k]
    }
    if (object(x.prf)) {
      extensions.prf = object(x.prf.eval)
        ? { eval: { first: 'AQ', ...('second' in x.prf.eval ? { second: 'Ag' } : {}) } }
        : {}
    }
    if (x.credBlob) extensions.credBlob = 'AQ'
    if (object(x.largeBlob)) extensions.largeBlob = 'write' in x.largeBlob ? { write: 'AQ' } : x.largeBlob
  }
  const policy = {
    timeout,
    hints: Array.isArray(hints) ? [...new Set(hints)] : undefined,
    extensions,
    ...(kind === 'create'
      ? {
          pubKeyCredParams: offered.map((alg) => ({ type: 'public-key', alg })),
          authenticatorSelection: object(s) ? s : {},
          attestation: raw.attestation,
          attestationFormats: Array.isArray(attestationFormats)
            ? [...new Set(attestationFormats.filter((f) => formats.includes(f)))]
            : undefined,
        }
      : { userVerification: uv }),
  }
  return prefix + b64(utf(JSON.stringify({ kind, mediation, policy })))
}

export function restore(route: string, host: string) {
  check(route.startsWith(prefix), 'Unknown settings version')
  const data: unknown = JSON.parse(text(bytes(route.slice(prefix.length), 'Settings', 1, 3072)))
  check(object(data) && object(data.policy), 'Invalid settings')
  const { kind, mediation, policy } = data
  check(
    (kind === 'get' || kind === 'create') &&
      (mediation === 'optional' || (mediation === 'conditional' && kind === 'get')),
    'Invalid ceremony',
  )
  const ext = policy.extensions
  const write = object(ext) && object(ext.largeBlob) && 'write' in ext.largeBlob
  const base =
    kind === 'create'
      ? creation(host, 'demo-' + random(6))
      : {
          challenge: random(),
          rpId: host,
          ...(write ? { allowCredentials: [{ type: 'public-key', id: random() }] } : {}),
        }
  const req = request(kind, { ...base, ...policy }, host, mediation)
  check(fragment(req) === route, 'Unexpected or private settings')
  return req
}

export function playwright(req: RequestInfo) {
  const create = req.kind === 'create'
  const selection = req.raw.authenticatorSelection
  const platform = object(selection) && selection.authenticatorAttachment === 'platform'
  return `// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { test, expect } from '@playwright/test'

// Use Chromium and a local build of RS-Key Playground. Unsupported settings can fail.
test('RS-Key ${req.kind}', async ({page}) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  const {authenticatorId} = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: '${platform ? 'internal' : 'usb'}',
      hasResidentKey: true, hasUserVerification: true, isUserVerified: true,
      automaticPresenceSimulation: true, hasLargeBlob: true, hasPrf: true }
  })
  const site = process.env.PLAYGROUND_URL || 'http://localhost:4821/'
  const outcome = page.locator('.outcome h2')
  const click = (name:string) => page.getByRole('button',{name, exact:true}).click()
  try {
${
  create
    ? ''
    : `    await page.goto(site + '#${fragment(request('create', { ...creation(req.rp, 'demo', 'Discoverable credential'), extensions: { prf: {}, largeBlob: { support: 'preferred' }, credBlob: 'AQ' } }, req.rp))}')
    await click('Create passkey')
    await expect(outcome).toHaveText('Credential created')
`
}    await page.goto(site + '#${fragment(req)}')
    const editor = page.getByRole('region',{name:'${create ? 'Registration' : 'Authentication'} settings'}).getByLabel('Request JSON')
    await expect(editor).toBeVisible()
${
  !create && req.ids.length
    ? `    const {credentials} = await cdp.send('WebAuthn.getCredentials',{authenticatorId})
    const options = JSON.parse(await editor.inputValue())
    options.allowCredentials = [{type:'public-key', id: Buffer.from(credentials[0].credentialId,'base64').toString('base64url')}]
    await editor.fill(JSON.stringify(options))
`
    : ''
}    await click('${create ? 'Create passkey' : 'Authenticate'}')
    await expect(outcome).toHaveText('${create ? 'Credential created' : 'Signature verified'}', {timeout: 15000})
  } finally {
    await cdp.send('WebAuthn.removeVirtualAuthenticator',{authenticatorId})
    await cdp.detach()
  }
})
`
}

export function scenario(req: RequestInfo) {
  const url = location.origin + location.pathname + '#' + fragment(req)
  return el(
    'div',
    'stack',
    actions(
      copy(() => url, 'Copy settings link'),
      button(
        'Export Playwright',
        () => download('rskey-' + req.kind + '.spec.ts', playwright(req), 'text/plain'),
        'minor',
        'download',
      ),
    ),
    note(
      'Shares policy settings only. Accounts, challenges and extension data use disposable examples. Credential lists are omitted. For a blob write, replace the random ID. Playwright uses a fresh Chromium virtual authenticator.',
    ),
  )
}
