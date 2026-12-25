// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import type { Operation } from './session.ts'
import { label } from './algorithms.ts'
import { packetName } from './trace.ts'
import { help, type Topic } from './help.ts'
import { actions, button, el, facts } from './ui.ts'

export type Section = 'overview' | 'messages' | 'crypto' | 'extensions' | 'ctap' | 'raw' | 'learn'

export function learn(op: Operation, go: (section: Section) => void) {
  const { res, report, error, packets } = op
  const create = op.req.kind === 'create'
  const auth = report?.auth
  const steps: { name: string; view: HTMLElement }[] = []
  function add(
    name: string,
    topic: Topic,
    text: string,
    data: HTMLElement,
    target: Section,
    action: string,
  ) {
    steps.push({
      name,
      view: el(
        'div',
        'stack',
        el('h3', '', name, help(topic)),
        el('p', '', text),
        data,
        button(action, () => go(target), 'minor'),
      ),
    })
  }
  if (op.imported) {
    add(
      'Read the response',
      'client',
      'This JSON came from outside the playground. We can decode the browser data, but we have no original request to check the challenge or origin against.',
      facts({
        Type: report?.client?.type,
        Origin: report?.client?.origin,
        Challenge: report?.client?.challenge,
      }),
      'messages',
      'Inspect the response',
    )
  } else {
    const req = op.req
    add(
      'Start with a challenge',
      'challenge',
      'The site supplies a fresh random value. The browser includes it in the response so the site can spot a replay. Here the playground takes the role of the server.',
      facts({
        'Request challenge': req.challenge,
        ...(report?.client ? { 'Response challenge': report.client.challenge } : {}),
      }),
      'messages',
      'View the request',
    )
    add(
      create ? 'Ask for a new passkey' : 'Request a signature',
      create ? 'register' : 'signIn',
      create
        ? 'The site asks the browser to create a credential for its domain. It offers the algorithms it can verify, in order of preference.'
        : 'The site asks for a signature tied to this challenge. An empty allow list lets the authenticator look for a discoverable credential for this site.',
      facts({
        Method: create ? 'navigator.credentials.create()' : 'navigator.credentials.get()',
        'RP ID': req.rp,
        'User verification': req.uv,
        ...(create ? { Algorithms: req.offered.map(label).join(', ') } : { 'Allowed IDs': req.ids.length }),
      }),
      'raw',
      'See the request JSON',
    )
  }
  if (packets?.length) {
    const commands = packets.filter((p) => p.status === undefined)
    add(
      'Follow the emulator exchange',
      'ctap',
      'The client sends CTAP commands to the emulated key. Each reply has a status byte. A successful command alone cannot tell you whether the entire operation succeeded.',
      facts({
        Firmware: op.emulator,
        'Captured messages': packets.length,
        Commands: commands.map((p) => packetName(p)).join(' '),
        'Last message': packetName(packets[packets.length - 1]),
      }),
      'ctap',
      'Inspect CTAP messages',
    )
  }
  if (auth) {
    add(
      'Read the user checks',
      'uv',
      'A touch can confirm that someone is present. Verification goes further and can involve a PIN or biometrics. The response flags tell you which checks the key reports.',
      facts({
        'User present (UP)': auth.flags.UP,
        'User verified (UV)': auth.flags.UV,
        'Signature counter': auth.counter,
      }),
      'messages',
      'See all flags',
    )
  }
  if (auth?.attested) {
    add(
      'Find the public key',
      'algorithm',
      'The authenticator creates a key pair. The public key travels back to the site for future checks. The private key is never part of this WebAuthn response.',
      facts({
        Algorithm: label(auth.attested.alg),
        'Public key size': auth.attested.cose.length + ' bytes',
        'Attestation format': report?.att?.fmt,
      }),
      'crypto',
      'Inspect the public key',
    )
  } else if (res?.signature) {
    add(
      'Read the signature',
      'signIn',
      'The signature binds the authenticator data to a hash of the browser data. To verify it, the site needs the matching public key saved during registration.',
      facts({
        'Signature size': res.signature.length + ' bytes',
        'Browser data': res.clientDataJSON.length + ' bytes',
        'Authenticator data': res.authenticatorData && res.authenticatorData.length + ' bytes',
      }),
      'crypto',
      'Inspect the signature',
    )
  }
  const problem = report?.checks.find((c) => c.status === 'Failed' || c.status === 'Unsupported')
  const result = error
    ? error.explanation
    : op.imported
      ? 'The fields were decoded for inspection only. No account was verified and no credential was saved.'
      : report?.result === 'Registered'
        ? 'The playground saved the public key in this browser. Sign in with the same passkey to test a signature. Manufacturer trust is still unknown.'
        : report?.result === 'Verified'
          ? 'The signature matched the saved public key. The playground also checked the challenge, origin and RP ID. This demo does not create a server session.'
          : problem?.detail ||
            'Verification did not complete successfully. Review the checks before using this result.'
  add(
    'Understand the result',
    create ? 'register' : 'signIn',
    result,
    facts({
      Result: error?.name ?? report?.result ?? 'Incomplete',
      ...(problem ? { 'Check to review': problem.name } : {}),
    }),
    'overview',
    'Review the outcome',
  )

  const rail = el('ol', 'guide-steps')
  const content = el('div', 'guide-content')
  const count = el('span', 'mono muted')
  count.setAttribute('role', 'status')
  const previous = button('Back', () => show(index - 1), 'button')
  const next = button(
    'Next',
    () => {
      if (index + 1 < steps.length) show(index + 1)
      else go('overview')
    },
    'button primary',
  )
  let index = 0
  const targets = steps.map(({ name }, i) => {
    const b = button(name, () => show(i), 'guide-step')
    b.setAttribute('aria-label', 'Step ' + (i + 1) + ' · ' + name)
    b.prepend(el('span', 'mono', String(i + 1).padStart(2, '0')))
    rail.append(el('li', '', b))
    return b
  })
  function show(i: number) {
    index = i
    targets.forEach((b, n) => {
      b.setAttribute('aria-current', i === n ? 'step' : 'false')
    })
    count.textContent = 'Step ' + (index + 1) + ' of ' + steps.length
    content.replaceChildren(steps[index].view)
    previous.disabled = !i
    next.textContent = i + 1 === steps.length ? 'Finish' : 'Next'
  }
  show(0)
  return el('div', 'guide', rail, el('div', 'stack', count, content, actions(previous, next)))
}
