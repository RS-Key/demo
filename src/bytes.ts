// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

export type Bytes = Uint8Array<ArrayBuffer>
export const utf = (s: string) => new TextEncoder().encode(s)
export const text = (b: Bytes) => new TextDecoder('utf-8', { fatal: true }).decode(b)
export const hex = (b: Bytes) => Array.from(b, (n) => n.toString(16).padStart(2, '0')).join('')
export const random = (n = 32) => b64(crypto.getRandomValues(new Uint8Array(n)))
export const sha256 = async (data: Bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', data))
export function join(...parts: Bytes[]) {
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0))
  let p = 0
  for (const b of parts) {
    out.set(b, p)
    p += b.length
  }
  return out
}
export function b64(b: Bytes) {
  let raw = ''
  for (let i = 0; i < b.length; i += 8192) raw += String.fromCharCode(...b.subarray(i, i + 8192))
  return btoa(raw).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
export function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}
export function bytes(value: unknown, label = 'Value', min = 0, max = 1048576): Bytes {
  const err = label + ' must be unpadded Base64URL (' + min + '–' + max + ' bytes).'
  check(
    typeof value === 'string' &&
      value.length <= Math.ceil((max * 4) / 3) &&
      /^[a-zA-Z0-9_-]*$/.test(value) &&
      value.length % 4 !== 1,
    err,
  )
  const bin = Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))
  check(bin.length >= min && bin.length <= max && b64(bin) === value, err)
  return bin
}
export type Dict = Record<string, unknown>
export function object(x: unknown): x is Dict {
  return !!x && typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype
}
export function plain(value: unknown): unknown {
  if (value instanceof ArrayBuffer) return b64(new Uint8Array(value))
  if (ArrayBuffer.isView(value))
    return b64(
      new Uint8Array(
        value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer,
      ),
    )
  if (value instanceof Map) return Object.fromEntries([...value].map(([k, v]) => [k, plain(v)]))
  if (Array.isArray(value)) return value.map(plain)
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]))
  return value
}
export const json = (value: unknown) => JSON.stringify(plain(value), null, 2)
export function uuid(b: Bytes) {
  return hex(b).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}
