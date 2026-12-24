// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { type Bytes, b64, check, hex, text, uuid } from './bytes.ts'

type Atom = number | string | boolean | null | Bytes
export type Value = Atom | Value[] | Fields
export type Fields = Map<string | number, Value>

// CTAP uses definite-length CBOR. The credential key and extensions are consecutive items.
export function readCBOR(data: Bytes, start = 0) {
  let pos = start,
    budget = 8192
  function take(n: number) {
    check(Number.isSafeInteger(n) && n >= 0 && pos + n <= data.length, 'Truncated CBOR item')
    pos += n
    return data.slice(pos - n, pos)
  }
  function item(depth: number): Value {
    check(depth < 24 && --budget >= 0, 'CBOR complexity limit exceeded')
    const tag = take(1)[0],
      type = tag >> 5,
      info = tag & 31
    if (tag === 244 || tag === 245) return tag === 245
    if (tag === 246) return null
    check(info <= 27 && type < 6, 'Unsupported CBOR type or indefinite length')
    const n = info < 24 ? info : take(2 ** (info - 24)).reduce((acc, b) => acc * 256 + b, 0)
    check(Number.isSafeInteger(n), 'Unsafe CBOR length or integer')
    if (type === 0) return n
    if (type === 1) return -1 - n
    if (type === 2) return take(n)
    if (type === 3) return text(take(n))
    check(n <= budget, 'Too many CBOR entries')
    if (type === 4) return Array.from({ length: n }, () => item(depth + 1))
    const result: Fields = new Map()
    for (let i = 0; i < n; i++) {
      const key = item(depth + 1)
      check(typeof key === 'number' || typeof key === 'string', 'Invalid CBOR map key')
      check(
        !result.has(key) &&
          !result.has(String(key)) &&
          !(typeof key === 'string' && String(Number(key)) === key && result.has(Number(key))),
        'Duplicate CBOR key',
      )
      result.set(key, item(depth + 1))
    }
    return result
  }
  const value = item(0)
  return { value, end: pos }
}
export function decodeMap(raw: Bytes) {
  const { value, end } = readCBOR(raw)
  check(value instanceof Map && end === raw.length, 'Expected one complete CBOR map')
  return value
}
export function diagnostic(v: Value): string {
  if (v instanceof Uint8Array) return "h'" + hex(v) + "'"
  if (v instanceof Map)
    return '{' + [...v].map(([k, x]) => JSON.stringify(k) + ': ' + diagnostic(x)).join(', ') + '}'
  if (Array.isArray(v)) return '[' + v.map(diagnostic).join(', ') + ']'
  return JSON.stringify(v)
}
export function binary(x: unknown, name: string): Bytes {
  check(x instanceof Uint8Array && x.length > 0, 'Missing or invalid ' + name)
  return x as Bytes
}
export type Segment = { name: string; start: number; end: number }
export function parseAuth(raw: Bytes) {
  check(raw.length >= 37 && raw.length <= 131072, 'Invalid authenticator data length')
  const header = new DataView(raw.buffer, raw.byteOffset, raw.length)
  const flag = raw[32]
  const flags = {
    UP: !!(flag & 1),
    UV: !!(flag & 4),
    BE: !!(flag & 8),
    BS: !!(flag & 16),
    AT: !!(flag & 64),
    ED: !!(flag & 128),
  }
  const segments: Segment[] = []
  let pos = 0
  function field(name: string, end: number) {
    check(end <= raw.length, 'Truncated ' + name)
    segments.push({ name, start: pos, end })
    const part = raw.slice(pos, end)
    pos = end
    return part
  }
  const rpHash = field('RP ID hash', 32)
  field('Flags', 33)
  field('Signature counter', 37)
  let attested: { aaguid: string; id: string; key: Fields; cose: Bytes; alg: number } | undefined
  if (flags.AT) {
    const aaguid = uuid(field('AAGUID', pos + 16))
    field('ID length', pos + 2)
    const length = header.getUint16(pos - 2)
    check(length >= 1 && length <= 1023, 'Invalid credential ID length')
    const id = b64(field('Credential ID', pos + length))
    const { value: key, end } = readCBOR(raw, pos)
    check(key instanceof Map && typeof key.get(3) === 'number', 'Malformed COSE public key')
    const cose = field('COSE public key', end)
    attested = { aaguid, id, key, cose, alg: key.get(3) as number }
  }
  let extensions: Fields | undefined
  if (flags.ED) {
    extensions = decodeMap(field('Extensions', raw.length))
    check(
      extensions.size && [...extensions.keys()].every((k) => typeof k === 'string'),
      'Invalid authenticator extensions',
    )
  }
  check(pos === raw.length, 'Unexpected bytes after authenticator data')
  return { raw, segments, rpHash, flags, counter: header.getUint32(33), attested, extensions }
}
export function parseAttestation(raw: Bytes) {
  const map = decodeMap(raw),
    fmt = map.get('fmt'),
    statement = map.get('attStmt')
  check(
    typeof fmt === 'string' && fmt.length > 0 && fmt.length <= 64 && statement instanceof Map,
    'Invalid attestation object',
  )
  const authData = binary(map.get('authData'), 'authData')
  const chain = statement.get('x5c')
  check(
    chain === undefined || (Array.isArray(chain) && chain.length > 0 && chain.length <= 12),
    'Invalid certificate list',
  )
  const certs = chain?.map((v) => binary(v, 'certificate')) ?? []
  return { map, fmt, statement, authData, certs }
}
export type Auth = ReturnType<typeof parseAuth>
export type Attestation = ReturnType<typeof parseAttestation>
