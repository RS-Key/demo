// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { type Dict, check, hex, json, random } from './bytes.ts'
import { algorithms, label } from './algorithms.ts'
import {
  type Kind,
  type RequestInfo,
  attestation,
  creation,
  hints,
  presets,
  protection,
  request,
  transports,
  uvOptions,
} from './request.ts'
import { explained, help } from './help.ts'
import { scenario } from './scenario.ts'
import { picker } from './picker.ts'
import type { Saved } from './storage.ts'
import {
  actions,
  button,
  copy,
  details,
  el,
  errorBox,
  facts,
  field,
  input,
  note,
  recordView,
  row,
  shorten,
  tick,
} from './ui.ts'

export const host = location.hostname
function algorithmOrder() {
  let ids: number[] = []
  const list = el('div', 'order')
  function refresh(values: number[]) {
    ids = values
    list.replaceChildren()
    for (const id of [...ids, ...algorithms.map((a) => a.id).filter((x) => !ids.includes(x))]) {
      const i = ids.indexOf(id)
      const t = tick(label(id), i >= 0)
      t.input.onchange = () => refresh(i < 0 ? [...ids, id] : ids.filter((x) => x !== id))
      const line = el('div', 'choice', t.node)
      if (i >= 0)
        for (const d of [-1, 1]) {
          const move = button(
            d === 1 ? '↓' : '↑',
            () => {
              const next = ids.slice()
              next.splice(i, 1)
              next.splice(i + d, 0, id)
              refresh(next)
            },
            'order-button',
          )
          move.addEventListener('click', () => list.dispatchEvent(new Event('input', { bubbles: true })))
          move.disabled = i + d < 0 || i + d >= ids.length
          move.setAttribute('aria-label', 'Move ' + label(id) + (d === 1 ? ' down' : ' up'))
          line.append(move)
        }
      list.append(line)
    }
  }
  return {
    node: details(
      'Algorithms and preference order',
      el(
        'p',
        'muted',
        'Checked algorithms are requested from top to bottom. Browser filtering varies.',
        help('algorithm'),
      ),
      list,
      note(
        'Composite IDs −54 to −58 follow draft-07. They require a composite-pqc build and verification of both signatures.',
      ),
    ),
    set: refresh,
    get: () => ids.map((alg) => ({ type: 'public-key', alg })),
  }
}
function extensions(create: boolean) {
  const props = tick('Report discoverability (credProps)', true),
    min = tick('Request minPinLength'),
    hmac = tick('Request hmacCreateSecret')
  const cred = input('Credential blob', '', 'Base64URL, up to 128 bytes'),
    read = tick('Read credential blob')
  const policy = picker('Credential protection', [['', 'Default'], ...protection], '')
  const enforce = tick('Require the selected policy')
  const blob = picker(
    'Large blob',
    create ? ['off', 'preferred', 'required'] : ['off', 'read', 'write'],
    'off',
    help('largeBlob'),
  )
  const write = input('Large blob data', '', 'Base64URL')
  const blobField = field('Large blob data', write, 'Writes replace existing test data on this credential.')
  blobField.hidden = true
  blob.onchange = () => {
    blobField.hidden = blob.value !== 'write'
  }
  const prf = tick('Request PRF'),
    first = input('First PRF input', '', 'Base64URL'),
    second = input('Second PRF input', '', 'Optional Base64URL')
  const inputs = el(
    'div',
    'stack',
    field('First PRF input', first),
    field('Second PRF input', second),
    button(
      'Generate input',
      () => {
        first.value = random()
      },
      'minor',
    ),
    note('Results stay in memory and are hidden until you reveal them.'),
  )
  inputs.hidden = true
  prf.input.onchange = () => {
    inputs.hidden = !prf.input.checked
  }
  const node = details(
    'Extensions',
    el(
      'p',
      'muted',
      'A browser can ignore extensions. Missing output is inconclusive.',
      help('extensions'),
    ),
    create
      ? el(
          'div',
          'stack',
          props.node,
          min.node,
          hmac.node,
          policy.node,
          enforce.node,
          explained('Credential blob', cred, 'credBlob'),
        )
      : el('div', 'inline-option', read.node, help('credBlob')),
    blob.node,
    note(create ? 'Request storage support for this passkey.' : 'Use one allowed credential for writes.'),
    blobField,
    el('div', 'inline-option', prf.node, help('prf')),
    inputs,
  )
  function get() {
    const ext: Dict = {}
    if (create) {
      if (props.input.checked) ext.credProps = true
      if (min.input.checked) ext.minPinLength = true
      if (hmac.input.checked) ext.hmacCreateSecret = true
      if (policy.value) ext.credentialProtectionPolicy = policy.value
      if (enforce.input.checked) ext.enforceCredentialProtectionPolicy = true
      if (cred.value) ext.credBlob = cred.value
    } else if (read.input.checked) ext.getCredBlob = true
    if (blob.value !== 'off') {
      if (blob.value === 'write') check(write.value, 'Enter the blob to write.')
      ext.largeBlob = create
        ? { support: blob.value }
        : blob.value === 'read'
          ? { read: true }
          : { write: write.value }
    }
    if (prf.input.checked) {
      check(first.value || (!second.value && create), 'Enter a first PRF input.')
      ext.prf = first.value
        ? { eval: { first: first.value, ...(second.value ? { second: second.value } : {}) } }
        : {}
    }
    return ext
  }
  return { node, get }
}
export function editor(
  kind: Kind,
  submit: (req: RequestInfo) => Promise<boolean>,
  activate: (mainField: boolean) => void,
) {
  const create = kind === 'create'
  const form = el('form', 'play-step')
  form.id = 'step-' + kind
  form.setAttribute('aria-label', create ? 'Registration' : 'Authentication')
  const fields = el('fieldset', 'stack')
  const advanced = el('section', 'advanced stack')
  advanced.setAttribute('aria-label', create ? 'Registration settings' : 'Authentication settings')
  advanced.hidden = true
  const preset = picker('Preset', Object.keys(presets), 'Standard passkey')
  const challenge = input('Challenge', random()),
    timeout = input('Timeout', '60000', '', 'number'),
    rp = input('RP ID', host)
  const regen = button(
    'New challenge',
    () => {
      challenge.value = random()
    },
    'minor',
  )
  const hintChecks = hints.map((h) => tick(h))
  const name = input('RP name', 'RS-Key Playground')
  const generate = () => 'demo-' + hex(crypto.getRandomValues(new Uint8Array(3)))
  const username = input('Username', generate(), 'Test username')
  username.maxLength = 100
  const display = input('Display name', '', 'Same as username')
  const userId = input('User ID', random())
  const shuffle = button(
    '',
    () => {
      username.value = generate()
      userId.value = random()
      username.dispatchEvent(new Event('input', { bubbles: true }))
    },
    'shuffle',
    'shuffle',
  )
  shuffle.title = 'Generate username'
  shuffle.setAttribute('aria-label', shuffle.title)
  const attach = picker(
    'Authenticator type',
    [
      ['', 'Any authenticator'],
      ['cross-platform', 'Security key or phone'],
      ['platform', 'This device'],
    ],
    '',
    help('attachment'),
  )
  const rk = picker('Discoverable credential', uvOptions, 'preferred', help('discoverable'))
  const uv = picker('User verification', uvOptions, 'preferred', help('uv'))
  const att = picker('Attestation', attestation, 'none', help('attestation'))
  const algs = algorithmOrder(),
    ext = extensions(create)
  let records: Saved[] = []
  const account = picker('Saved passkey', [], '')
  const ids = el('textarea')
  ids.rows = 2
  ids.placeholder = 'One Base64URL ID per line'
  const transportChecks = transports.map((t) => tick(t))
  const conditional = tick('Conditional mediation')
  const autofill = input('Passkey autofill', '', 'Choose a passkey from autofill')
  autofill.setAttribute('autocomplete', 'username webauthn')
  const auto = field(
    'Passkey autofill',
    autofill,
    'Start authentication, then focus this field to open passkey suggestions.',
  )
  auto.hidden = true
  function syncRecord() {
    const r = records.find((x) => x.id === account.value)
    ids.value = r?.id ?? ''
    transportChecks.forEach((t, i) => {
      t.input.checked = r?.transports.includes(transports[i]) ?? false
    })
    if (r) {
      conditional.input.checked = false
      auto.hidden = true
    }
  }
  account.onchange = () => {
    syncRecord()
    update(records)
  }
  conditional.input.onchange = () => {
    auto.hidden = !conditional.input.checked
    if (conditional.input.checked) {
      update(records, '')
    }
  }
  const list = details(
    create ? 'Exclude credentials' : 'Allow list and transports',
    explained('Credential IDs', ids, 'credential'),
    el('div', 'choices', ...transportChecks.map((t) => t.node)),
    note('Transport hints apply to each listed ID. Leave all unchecked to let the browser decide.'),
  )
  if (create)
    list.lastElementChild?.append(
      button(
        'List all saved IDs',
        () => {
          ids.value = records.map((r) => r.id).join('\n')
        },
        'minor',
      ),
    )
  else
    ids.oninput = () => {
      update(records, ids.value.trim() ? '.manual' : '')
      if (ids.value.trim()) {
        auto.hidden = true
        conditional.input.checked = false
      }
    }
  function apply() {
    const p = creation(host, username.value, preset.value as keyof typeof presets)
    attach.value = p.authenticatorSelection.authenticatorAttachment ?? ''
    rk.value = p.authenticatorSelection.residentKey
    uv.value = p.authenticatorSelection.userVerification
    att.value = p.attestation
    hintChecks.forEach((t, i) => {
      t.input.checked = p.hints?.includes(hints[i]) ?? false
    })
    algs.set(p.pubKeyCredParams.map((x) => x.alg))
  }
  preset.onchange = apply
  if (create) {
    apply()
    fields.append(
      preset.node,
      row(attach.node, rk.node),
      row(uv.node, att.node),
      note(
        'Enterprise attestation requires browser policy and an approved RP. Direct attestation may identify a device.',
      ),
      details(
        'Relying party and user',
        field('RP name', name),
        explained('RP ID', rp, 'rp', 'Restricted to this hostname.'),
        field('Display name', display),
        field('User ID · Base64URL', userId),
        button(
          'Generate user ID',
          () => {
            userId.value = random()
          },
          'minor',
        ),
      ),
      algs.node,
    )
    fields.addEventListener('change', (e) => {
      if (e.target !== preset.trigger) preset.value = 'Custom'
    })
  } else {
    fields.append(
      uv.node,
      conditional.node,
      note('A discoverable passkey needs a matching public key in this browser.'),
    )
  }
  fields.append(
    list,
    details(
      'Challenge, timeout and hints',
      !create && explained('RP ID', rp, 'rp', 'Restricted to this hostname.'),
      explained('Challenge · Base64URL', challenge, 'challenge'),
      regen,
      field('Timeout · ms', timeout),
      el('span', 'label', 'Authenticator hints'),
      el('div', 'choices', ...hintChecks.map((t) => t.node)),
    ),
    ext.node,
  )
  function options() {
    const chosen = transportChecks.flatMap((t, i) => (t.input.checked ? [transports[i]] : []))
    const descriptors = ids.value
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => ({ id, type: 'public-key', ...(chosen.length ? { transports: chosen } : {}) }))
    const h = hintChecks.flatMap((t, i) => (t.input.checked ? [hints[i]] : []))
    const base = {
      challenge: challenge.value,
      timeout: Number(timeout.value),
      ...(h.length ? { hints: h } : {}),
      extensions: ext.get(),
    }
    return create
      ? {
          ...base,
          rp: { id: rp.value, name: name.value },
          user: {
            id: userId.value,
            name: username.value.trim(),
            displayName: display.value.trim() || username.value.trim(),
          },
          authenticatorSelection: {
            ...(attach.value ? { authenticatorAttachment: attach.value } : {}),
            userVerification: uv.value,
            residentKey: rk.value,
          },
          attestation: att.value,
          pubKeyCredParams: algs.get(),
          ...(descriptors.length ? { excludeCredentials: descriptors } : {}),
        }
      : {
          ...base,
          rpId: rp.value,
          userVerification: uv.value,
          ...(descriptors.length ? { allowCredentials: descriptors } : {}),
        }
  }
  const raw = el('textarea', 'raw')
  raw.setAttribute('aria-label', 'Request JSON')
  raw.spellcheck = false
  const problem = el('div')
  const rawView = el(
    'div',
    'stack',
    note(
      'Edit publicKey as JSON. Encode binary fields as unpadded Base64URL. Returning to fields discards JSON edits.',
    ),
    raw,
    actions(
      copy(() => raw.value, 'Copy request'),
      button(
        'New challenge',
        () => {
          try {
            const x = JSON.parse(raw.value)
            x.challenge = random()
            raw.value = json(x)
            problem.replaceChildren()
          } catch {
            problem.replaceChildren(errorBox('Enter valid JSON first.'))
          }
        },
        'minor',
      ),
    ),
  )
  rawView.hidden = true
  const run = button(
    create ? 'Create passkey' : 'Authenticate',
    () => {},
    'button',
    create ? 'finger' : 'key',
  )
  run.type = 'submit'
  const mainField = create ? el('div', 'username', field('Username', username), shuffle) : account.node
  const back = button('Back to fields', () => setRaw(false), 'minor')
  const rawNotice = el('div', 'between json-source', note('Using custom JSON'), back)
  rawNotice.hidden = true
  const preview = details('Request preview')
  const view = preview.lastElementChild as HTMLElement
  const mode = button(
    'Edit JSON',
    () => {
      try {
        if (!rawView.hidden) {
          setRaw(false)
          return
        }
        raw.value = json(options())
        setRaw(true)
        raw.focus()
      } catch (e) {
        problem.replaceChildren(errorBox(String(e)))
      }
    },
    'minor',
    'braces',
  )
  const header = el(
    'div',
    'between',
    el('h3', '', create ? 'Registration settings' : 'Authentication settings'),
    mode,
  )
  const intro = el(
    'div',
    'step-intro',
    el(
      'h2',
      '',
      el('span', 'step', create ? '01' : '02'),
      create ? 'Register' : 'Sign in',
      help(create ? 'register' : 'signIn'),
    ),
    el(
      'p',
      '',
      create ? 'Use a security key, phone or this device.' : 'Use the same passkey to verify your sign-in.',
    ),
  )
  const action = el('div', 'step-action', mainField, rawNotice, auto, run)
  advanced.append(header, fields, rawView, preview)
  form.append(intro, action, problem)
  const build = () =>
    request(
      kind,
      rawView.hidden ? options() : JSON.parse(raw.value),
      host,
      conditional.input.checked ? 'conditional' : 'optional',
    )
  function enable() {
    run.disabled =
      !create &&
      advanced.hidden &&
      !records.length &&
      !ids.value.trim() &&
      rawView.hidden &&
      !conditional.input.checked
  }
  function setRaw(active: boolean) {
    mainField.hidden = fields.hidden = active
    rawView.hidden = rawNotice.hidden = !active
    mode.textContent = active ? 'Back to fields' : 'Edit JSON'
    problem.replaceChildren()
    enable()
    previewRequest()
  }
  function previewRequest() {
    if (!preview.open) return
    try {
      const req = build()
      view.replaceChildren(
        facts({
          'RP ID': req.rp,
          Timeout: req.timeout / 1000 + ' s',
          'User verification': req.uv,
          ...(create
            ? {
                'Algorithm order': req.offered.map(label).join(' → '),
                Attestation: req.raw.attestation ?? 'none',
              }
            : { 'Allow list': req.ids.length || 'Discoverable', Mediation: req.mediation }),
          'Requested extensions': Object.keys(req.raw.extensions ?? {}).join(', ') || 'None',
        }),
        scenario(req),
        recordView(req.raw),
      )
    } catch (e) {
      view.replaceChildren(note(e instanceof Error ? e.message : String(e)))
    }
  }
  preview.ontoggle = previewRequest
  function edited(mainField: boolean) {
    activate(mainField)
    problem.replaceChildren()
    previewRequest()
  }
  for (const root of [form, advanced]) {
    root.addEventListener('input', (e) => {
      if (e.target !== autofill) edited(root === form)
    })
    root.addEventListener('change', (e) => {
      if (e.target !== autofill) edited(root === form)
    })
    root.addEventListener('click', (e) => {
      if (e.target instanceof Element && e.target.closest('button[type="button"]:not([role="combobox"])'))
        previewRequest()
    })
  }
  form.onsubmit = async (e) => {
    e.preventDefault()
    try {
      const req = build()
      problem.replaceChildren()
      if (
        conditional.input.checked &&
        !(await globalThis.PublicKeyCredential?.isConditionalMediationAvailable?.())
      )
        throw Error('Conditional mediation is unavailable in this browser.')
      if (!form.isConnected || run.matches(':disabled')) return
      const accepted = await submit(req)
      challenge.value = random()
      if (!rawView.hidden) raw.value = json({ ...req.raw, challenge: challenge.value })
      if (create && accepted && rawView.hidden) userId.value = random()
      previewRequest()
    } catch (e) {
      problem.replaceChildren(errorBox(e instanceof Error ? e.message : String(e)))
      problem.scrollIntoView({ block: 'nearest' })
    }
  }
  function update(saved: Saved[], selected?: string) {
    const initial = !records.length && !ids.value.trim()
    records = saved
    if (create) return
    const prev = account.value
    const manual = prev === '.manual'
    const keep = manual || (!initial && !prev) || saved.some((r) => r.id === prev)
    const id = selected ?? (keep ? prev : (saved[0]?.id ?? ''))
    const choices: [string, string][] = saved.map((r) => [r.id, r.username + ' · ' + shorten(r.id)])
    choices.push(['', saved.length ? 'Let my device choose' : 'Register a passkey first'])
    if (id === '.manual') choices.push(['.manual', 'Custom allow list'])
    account.replace(choices, id)
    account.trigger.disabled = !saved.length && id !== '.manual'
    if (id !== '.manual' && (selected !== undefined || !keep)) syncRecord()
    enable()
    previewRequest()
  }
  return {
    form,
    advanced,
    run,
    username,
    auto,
    update,
    load(req: RequestInfo) {
      conditional.input.checked = req.mediation === 'conditional'
      auto.hidden = !conditional.input.checked
      raw.value = json(req.raw)
      setRaw(true)
      raw.focus()
    },
    setAdvanced(open: boolean) {
      advanced.hidden = !open
      back.hidden = open
      enable()
      previewRequest()
    },
    use(saved: Saved[], id: string) {
      if (!rawView.hidden && !confirm('Discard the custom authentication JSON and use this passkey?'))
        return false
      setRaw(false)
      update(saved, id)
      return true
    },
  }
}
