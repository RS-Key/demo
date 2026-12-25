// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { signals } from './signals.ts'
import { origins } from './origins.ts'
import { explorer } from './explorer.ts'
import type { Dict } from './bytes.ts'
import { algorithms, probe } from './algorithms.ts'
import { type Operation, diagnosticReport } from './session.ts'
import { actions, button, details, el, facts, note, save } from './ui.ts'
async function measure(test: () => Promise<unknown>) {
  try {
    return await test()
  } catch {
    return 'Probe unavailable'
  }
}
export async function compatibility(parent: HTMLElement, operations: Operation[]) {
  const api = globalThis.PublicKeyCredential
  const environment: Dict = {
    'Secure context': isSecureContext,
    'WebAuthn API':
      !!api &&
      typeof navigator.credentials?.create === 'function' &&
      typeof navigator.credentials?.get === 'function',
    'Platform authenticator': api?.isUserVerifyingPlatformAuthenticatorAvailable
      ? await measure(() => api.isUserVerifyingPlatformAuthenticatorAvailable())
      : 'Unavailable',
    'Conditional mediation': api?.isConditionalMediationAvailable
      ? await measure(() => api.isConditionalMediationAvailable())
      : 'Unavailable',
    'Web Crypto': !!globalThis.crypto?.subtle,
    'IndexedDB API': 'indexedDB' in globalThis,
    Browser: navigator.userAgent,
    Platform: navigator.platform,
  }
  const caps =
    typeof api?.getClientCapabilities === 'function'
      ? await measure(() => api.getClientCapabilities())
      : 'Unavailable'
  const box = el(
    'div',
    'stack',
    el('h2', '', 'Browser'),
    facts(environment),
    note('User agent and platform strings may be reduced or inaccurate.'),
    details(
      'Client capabilities',
      typeof caps === 'object' && caps ? facts(caps as Dict) : note('Capability reporting unavailable.'),
    ),
  )
  const results: Dict = {}
  const local = el('div', 'stack')
  const download = button(
    'Export diagnostic report',
    () =>
      save(
        'diagnostics',
        diagnosticReport({ environment, capabilities: caps, localVerification: results }, operations),
      ),
    'button',
    'download',
  )
  download.disabled = true
  box.append(
    explorer(),
    origins(),
    signals(operations),
    actions(download),
    note(
      'Includes browser information and session outcomes. Omits user and credential IDs, raw requests, signatures, error messages and PRF results.',
    ),
  )
  const support = el(
    'div',
    'stack',
    el('h2', '', 'Local verification'),
    note(
      'These probes sign and verify disposable test messages. WebAuthn does not expose a complete list of browser or device algorithms.',
    ),
    local,
  )
  parent.replaceChildren(box, support)
  const probes = new Map<string, Promise<string>>()
  for (const a of algorithms) {
    if (!parent.isConnected) return
    const key = [a.family, a.curve ?? a.name, a.hash].join('.')
    if (!probes.has(key))
      probes.set(
        key,
        probe(a).catch(() => 'Unavailable'),
      )
    results[a.name + ' (' + a.id + ')'] = await probes.get(key)
    local.replaceChildren(facts(results))
  }
  download.disabled = false
}
