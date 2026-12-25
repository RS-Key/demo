// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import type { Bytes } from './bytes.ts'

/** The flash, the fuses and the firmware of the emulated key. The RS-Key emulator page has the same format. */
export const DATABASE = 'rsk-emu'
const SECTORS = 'sectors'
const BOARD = 'board'

/** The firmware of the last visit. `name` is its SHA-256. */
export interface Kept {
  name: string
  version: string
  bytes: Bytes
}
interface Batch {
  sectors: [number, Bytes][]
  fuses?: Uint32Array
  image?: Kept
}
export type Store = Awaited<ReturnType<typeof openStore>>

function done<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
/** Two tabs would overwrite the flash of each other. The lock lasts as long as the worker. */
export function holdBoard() {
  return new Promise<boolean>((resolve, reject) => {
    navigator.locks
      .request(DATABASE, { ifAvailable: true }, (lock) => {
        resolve(!!lock)
        return lock && new Promise<void>(() => {})
      })
      .catch(reject)
  })
}
export async function openStore() {
  const request = indexedDB.open(DATABASE, 1)
  request.onupgradeneeded = () => {
    request.result.createObjectStore(SECTORS)
    request.result.createObjectStore(BOARD)
  }
  const db = await done(request)
  return {
    async load(flashSize: number, sectorSize: number) {
      const tx = db.transaction([SECTORS, BOARD])
      const [keys, sectors, fuses, kept] = await Promise.all([
        done(tx.objectStore(SECTORS).getAllKeys() as IDBRequest<number[]>),
        done(tx.objectStore(SECTORS).getAll() as IDBRequest<Bytes[]>),
        done(tx.objectStore(BOARD).get('fuses') as IDBRequest<Uint32Array | undefined>),
        done(tx.objectStore(BOARD).get('image') as IDBRequest<Kept | undefined>),
      ])
      // The emulator page of RS-Key keeps an image without a version.
      const image = kept?.version ? kept : undefined
      if (!fuses) return { image }
      const flash = new Uint8Array(flashSize).fill(0xff)
      keys.forEach((index, i) => {
        flash.set(sectors[i], index * sectorSize)
      })
      return { image, flash, fuses }
    },
    /** One transaction for each save, so that the flash is always from one moment. */
    save({ sectors, fuses, image }: Batch) {
      const tx = db.transaction([SECTORS, BOARD], 'readwrite', { durability: 'strict' })
      const flash = tx.objectStore(SECTORS)
      for (const [index, data] of sectors)
        if (data.every((b) => b === 0xff)) flash.delete(index)
        else flash.put(data, index)
      if (fuses) tx.objectStore(BOARD).put(fuses, 'fuses')
      if (image) tx.objectStore(BOARD).put(image, 'image')
      return new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
      })
    },
  }
}
