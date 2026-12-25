// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { type Dict, b64, bytes, check, object, random } from './bytes.ts'
import { suites } from './composite.ts'
import { algorithm } from './algorithms.ts'

export type Kind = 'create' | 'get'
export type Mediation = 'optional' | 'conditional' | 'required' | 'silent'
export const transports = ['usb', 'nfc', 'ble', 'hybrid', 'internal', 'smart-card']
export const hints = ['security-key', 'client-device', 'hybrid']
export const uvOptions = ['preferred', 'required', 'discouraged']
export const protection = [
  'userVerificationOptional',
  'userVerificationOptionalWithCredentialIDList',
  'userVerificationRequired',
]
export const attestation = ['none', 'indirect', 'direct', 'enterprise']
export const presets = {
  'Standard passkey': {},
  'Hardware security key': { attachment: 'cross-platform', rk: 'discouraged', hint: 'security-key' },
  'Passwordless authentication': { uv: 'required', rk: 'required' },
  'Discoverable credential': { rk: 'required' },
  'User verification required': { uv: 'required' },
  'Attestation testing': { att: 'direct', attachment: 'cross-platform' },
  'Post-quantum credential': { algs: [-48, -49, -50], attachment: 'cross-platform' },
  'Composite ML-DSA (draft)': { algs: suites.map((s) => s.id), attachment: 'cross-platform' },
  Custom: {},
}
export function creation(host: string, name: string, preset: keyof typeof presets = 'Standard passkey') {
  const p = {
    attachment: '',
    hint: '',
    rk: 'preferred',
    uv: 'preferred',
    att: 'none',
    algs: [-7, -257, -8],
    ...presets[preset],
  }
  return {
    rp: { id: host, name: 'RS-Key Playground' },
    user: { id: random(), name, displayName: name },
    challenge: random(),
    timeout: 60000,
    pubKeyCredParams: p.algs.map((alg) => ({ type: 'public-key', alg })),
    authenticatorSelection: {
      residentKey: p.rk,
      userVerification: p.uv,
      ...(p.attachment ? { authenticatorAttachment: p.attachment } : {}),
    },
    attestation: p.att,
    ...(p.hint ? { hints: [p.hint] } : {}),
    extensions: { credProps: true },
  }
}
function oneOf(value: unknown, choices: string[], name: string) {
  check(typeof value === 'string' && choices.includes(value), 'Invalid ' + name)
  return value
}
function only(obj: Dict, allowed: string[]) {
  const extra = Object.keys(obj).filter((k) => !allowed.includes(k))
  check(!extra.length, 'Unexpected input: ' + extra.join(', '))
}
function nonempty(s: unknown, label: string): asserts s is string {
  check(
    typeof s === 'string' && s.trim() && s.length <= 256,
    label + ' is required (up to 256 characters).',
  )
}
function descriptors(raw: unknown) {
  if (raw === undefined) return []
  check(Array.isArray(raw) && raw.length <= 128, 'Expected up to 128 credential descriptors')
  return raw.map((d) => {
    check(object(d) && d.type === 'public-key', 'Expected a public-key descriptor')
    only(d, ['type', 'id', 'transports'])
    const id = bytes(d.id, 'Credential ID', 1, 1023)
    if (d.transports !== undefined)
      check(
        Array.isArray(d.transports) && d.transports.every((t) => transports.includes(t)),
        'Invalid transport',
      )
    return { ...d, id }
  })
}
function parseExtensions(value: unknown, create: boolean, allow: number) {
  check(object(value), 'Expected extensions object')
  const ext = { ...value }
  only(
    ext,
    create
      ? [
          'prf',
          'largeBlob',
          'credProps',
          'credentialProtectionPolicy',
          'enforceCredentialProtectionPolicy',
          'minPinLength',
          'credBlob',
          'hmacCreateSecret',
        ]
      : ['prf', 'largeBlob', 'getCredBlob'],
  )
  for (const name of [
    'credProps',
    'enforceCredentialProtectionPolicy',
    'minPinLength',
    'getCredBlob',
    'hmacCreateSecret',
  ]) {
    if (name in ext) check(typeof ext[name] === 'boolean', name + ' must be boolean')
  }
  if ('credBlob' in ext) ext.credBlob = bytes(ext.credBlob, 'credBlob', 1, 128)
  if ('credentialProtectionPolicy' in ext)
    oneOf(ext.credentialProtectionPolicy, protection, 'credential protection policy')
  if (ext.enforceCredentialProtectionPolicy)
    check(ext.credentialProtectionPolicy, 'Set a credential protection policy first')
  if ('largeBlob' in ext) {
    const l = ext.largeBlob
    check(object(l) && Object.keys(l).length === 1, 'Select one largeBlob operation')
    if (create) oneOf(l.support, ['preferred', 'required'], 'largeBlob support')
    else if ('write' in l) {
      check(allow === 1, 'Writing a large blob requires one allowed credential')
      ext.largeBlob = { write: bytes(l.write, 'largeBlob.write', 0, 65536) }
    } else check(l.read === true, 'Select largeBlob read or write')
  }
  if ('prf' in ext) {
    const p = ext.prf
    check(object(p), 'Expected PRF inputs')
    only(p, ['eval'])
    if ('eval' in p) {
      const ev = p.eval
      check(object(ev), 'Expected PRF evaluation inputs')
      only(ev, ['first', 'second'])
      ext.prf = {
        eval: {
          first: bytes(ev.first, 'PRF first', 1, 1024),
          ...('second' in ev ? { second: bytes(ev.second, 'PRF second', 1, 1024) } : {}),
        },
      }
    }
  }
  return ext
}
export function request(kind: Kind, raw: unknown, host: string, mediation: Mediation = 'optional') {
  check(object(raw), 'Expected a publicKey options object')
  const create = kind === 'create'
  only(raw, [
    'challenge',
    'timeout',
    'extensions',
    'hints',
    ...(create
      ? [
          'rp',
          'user',
          'pubKeyCredParams',
          'authenticatorSelection',
          'excludeCredentials',
          'attestation',
          'attestationFormats',
        ]
      : ['rpId', 'userVerification', 'allowCredentials']),
  ])
  const challenge = bytes(raw.challenge, 'Challenge', 16, 1024)
  const timeout = raw.timeout ?? 60000
  check(
    typeof timeout === 'number' && Number.isInteger(timeout) && timeout >= 1000 && timeout <= 600000,
    'Timeout must be 1000–600000 ms',
  )
  if (raw.hints !== undefined)
    check(Array.isArray(raw.hints) && raw.hints.every((x) => hints.includes(x)), 'Invalid hints')
  const rp = (create && object(raw.rp) ? raw.rp.id : raw.rpId) ?? host
  check(rp === host && host.length, 'Use the current hostname as RP ID: ' + host)
  const selected = descriptors(create ? raw.excludeCredentials : raw.allowCredentials)
  const extensions = parseExtensions(raw.extensions ?? {}, create, selected.length)
  const options: Dict = { ...raw, challenge, timeout, extensions }
  let user: { name: string; id: string } | undefined
  let uv: string
  let resident = false
  const offered: number[] = []
  if (create) {
    check(object(raw.rp) && object(raw.user), 'RP and user are required')
    only(raw.rp, ['name', 'id'])
    only(raw.user, ['id', 'name', 'displayName'])
    nonempty(raw.rp.name, 'RP name')
    nonempty(raw.user.name, 'Username')
    nonempty(raw.user.displayName, 'Display name')
    const id = bytes(raw.user.id, 'User ID', 1, 64)
    user = { id: b64(id), name: raw.user.name }
    options.user = { ...raw.user, id }
    if (raw.excludeCredentials) options.excludeCredentials = selected
    check(
      Array.isArray(raw.pubKeyCredParams) &&
        raw.pubKeyCredParams.length > 0 &&
        raw.pubKeyCredParams.length <= 64,
      'Select an algorithm',
    )
    for (const entry of raw.pubKeyCredParams) {
      check(
        object(entry) &&
          entry.type === 'public-key' &&
          typeof entry.alg === 'number' &&
          algorithm(entry.alg) &&
          !offered.includes(entry.alg),
        'Use distinct algorithms from the supported request list',
      )
      offered.push(entry.alg)
    }
    const sel = raw.authenticatorSelection ?? {}
    check(object(sel), 'Invalid authenticator selection')
    only(sel, ['residentKey', 'userVerification', 'authenticatorAttachment', 'requireResidentKey'])
    if ('requireResidentKey' in sel)
      check(typeof sel.requireResidentKey === 'boolean', 'Invalid requireResidentKey')
    if (sel.authenticatorAttachment !== undefined)
      oneOf(sel.authenticatorAttachment, ['platform', 'cross-platform'], 'attachment')
    if (sel.residentKey !== undefined) oneOf(sel.residentKey, uvOptions, 'resident key')
    resident =
      sel.residentKey === 'required' || (sel.residentKey === undefined && sel.requireResidentKey === true)
    uv = oneOf(sel.userVerification ?? 'preferred', uvOptions, 'user verification')
    oneOf(raw.attestation ?? 'none', attestation, 'attestation')
    if (raw.attestationFormats !== undefined)
      check(
        Array.isArray(raw.attestationFormats) && raw.attestationFormats.every((x) => typeof x === 'string'),
        'Invalid attestation formats',
      )
  } else {
    if (raw.allowCredentials) options.allowCredentials = selected
    uv = oneOf(raw.userVerification ?? 'preferred', uvOptions, 'user verification')
    if (mediation === 'conditional')
      check(!selected.length, 'Use discoverable credentials for conditional mediation')
  }
  return {
    kind,
    raw,
    options,
    mediation,
    challenge: b64(challenge),
    rp: host,
    uv,
    resident,
    timeout,
    user,
    offered,
    ids: selected.map((d) => b64(d.id)),
  }
}
export type RequestInfo = ReturnType<typeof request>
