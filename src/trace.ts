// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import type { Bytes } from './bytes.ts'

export interface Packet {
  command: number
  status?: number
  length: number
  bytes?: Bytes
  at: number
}
export type Trace = (packet: Packet) => void
export const traces = new WeakMap<AbortSignal, Trace>()
const commands = new Map([
  [1, 'makeCredential'],
  [2, 'getAssertion'],
  [4, 'getInfo'],
  [6, 'clientPIN'],
  [8, 'getNextAssertion'],
  [12, 'largeBlobs'],
])
const byte = (n: number) => '0x' + n.toString(16).padStart(2, '0')
export function packetName(p: Packet) {
  return (
    (commands.get(p.command) ?? 'Unknown') +
    ' ' +
    byte(p.command) +
    (p.status === undefined ? ' →' : ' ← ' + byte(p.status))
  )
}
