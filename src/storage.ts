// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { b64, bytes, check, object, sha256 } from './bytes.ts'
import { decodeMap } from './protocol.ts'
import { importKey } from './algorithms.ts'
import { transports } from './request.ts'

export interface Saved {
  id: string
  userId: string
  username: string
  rpId: string
  cose: string
  alg: number
  aaguid: string
  format: string
  attachment: string | null
  transports: string[]
  created: string
  lastUsed: string | null
  counter: number
  be: boolean
  bs: boolean
  discoverable: boolean | null
}
export function archive(records: Saved[]) {
  return { format: 'rskey-public-credentials', version: 1, records }
}
const fields = [
  'id',
  'userId',
  'username',
  'rpId',
  'cose',
  'alg',
  'aaguid',
  'format',
  'attachment',
  'transports',
  'created',
  'lastUsed',
  'counter',
  'be',
  'bs',
  'discoverable',
]
export async function validateArchive(data: unknown, host: string) {
  check(
    object(data) &&
      data.format === 'rskey-public-credentials' &&
      data.version === 1 &&
      Object.keys(data).length === 3 &&
      Array.isArray(data.records) &&
      data.records.length > 0 &&
      data.records.length <= 512,
    'Expected a v1 playground export with 1–512 records',
  )
  const list: Saved[] = []
  for (const item of data.records) {
    check(
      object(item) &&
        Object.keys(item).length === fields.length &&
        fields.every((f) => Object.hasOwn(item, f)),
      'Invalid credential fields',
    )
    const r = item as unknown as Saved
    check(r.rpId === host, 'The RP ID must match this host')
    check(
      typeof r.username === 'string' && r.username.trim() && r.username.length <= 256,
      'Invalid username',
    )
    bytes(r.id, 'Credential ID', 1, 1023)
    bytes(r.userId, 'User ID', 1, 64)
    check(!list.some((old) => old.id === r.id), 'Duplicate credential ID')
    check(
      typeof r.aaguid === 'string' && /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(r.aaguid),
      'Invalid AAGUID',
    )
    check(typeof r.format === 'string' && /^[\w.-]{1,64}$/.test(r.format), 'Invalid format')
    check(
      [null, 'platform', 'cross-platform'].includes(r.attachment) &&
        Array.isArray(r.transports) &&
        r.transports.length <= transports.length &&
        r.transports.every((t) => transports.includes(t)),
      'Invalid attachment or transports',
    )
    check(
      [r.created, ...(r.lastUsed === null ? [] : [r.lastUsed])].every(
        (t) => typeof t === 'string' && Number.isFinite(Date.parse(t)) && new Date(t).toISOString() === t,
      ),
      'Invalid timestamps',
    )
    check(Number.isInteger(r.counter) && r.counter >= 0 && r.counter <= 0xffffffff, 'Invalid counter')
    check(
      typeof r.be === 'boolean' &&
        typeof r.bs === 'boolean' &&
        (!r.bs || r.be) &&
        [true, false, null].includes(r.discoverable),
      'Invalid flags',
    )
    const key = decodeMap(bytes(r.cose, 'COSE key', 1, 8192))
    check(r.alg === key.get(3), 'COSE algorithm mismatch')
    await importKey(key)
    list.push(r)
  }
  return list
}
let opening: Promise<IDBDatabase> | undefined
function database() {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const conn = indexedDB.open('rskey-playground', 1)
    conn.onupgradeneeded = () => {
      conn.result.createObjectStore('credentials', { keyPath: 'id' })
      conn.result.createObjectStore('challenges')
    }
    conn.onsuccess = () => resolve(conn.result)
    conn.onerror = () => reject(conn.error)
    conn.onblocked = () => reject(new Error('Close other playground tabs and retry.'))
  })
  return opening
}
async function transaction<T>(
  names: string[],
  mode: IDBTransactionMode,
  run: (tx: IDBTransaction) => () => T,
) {
  const db = await database()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(names, mode)
    const read = run(tx)
    tx.oncomplete = () => resolve(read())
    tx.onabort = () => reject(tx.error ?? new Error('Local data changed. Reload and retry.'))
  })
}
export const all = () =>
  transaction(['credentials'], 'readonly', (tx) => {
    const q = tx.objectStore('credentials').getAll()
    return () => q.result as Saved[]
  })
export function insert(records: Saved[]) {
  return transaction(['credentials'], 'readwrite', (tx) => {
    for (const r of records) tx.objectStore('credentials').add(r)
    return () => undefined
  })
}
export function update(record: Saved) {
  return transaction(['credentials'], 'readwrite', (tx) => {
    const store = tx.objectStore('credentials'),
      q = store.get(record.id)
    q.onsuccess = () => {
      const prev: Saved = q.result
      if (
        !prev ||
        prev.cose !== record.cose ||
        prev.userId !== record.userId ||
        prev.created !== record.created
      ) {
        tx.abort()
        return
      }
      store.put({ ...record, counter: Math.max(prev.counter, record.counter) })
    }
    return () => undefined
  })
}
export function remove(id?: string) {
  return transaction(['credentials', 'challenges'], 'readwrite', (tx) => {
    if (id) tx.objectStore('credentials').delete(id)
    else {
      tx.objectStore('credentials').clear()
      tx.objectStore('challenges').clear()
    }
    return () => undefined
  })
}
export async function reserve(challenge: string) {
  const key = b64(await sha256(bytes(challenge)))
  try {
    await transaction(['challenges'], 'readwrite', (tx) => {
      tx.objectStore('challenges').add(true, key)
      return () => undefined
    })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'ConstraintError')
      throw new Error('Challenge already used. Generate a fresh challenge.')
    throw e
  }
}
