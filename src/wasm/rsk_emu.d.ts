// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

// The part of the generated module that this site uses.
type Bytes = Uint8Array<ArrayBuffer>
export default function init(input: { module_or_path: Promise<Response> | BufferSource }): Promise<unknown>
export function last_panic(): string
export function flash_size(): number
export function sector_size(): number
export enum State {
  Starting,
  Ready,
  Asking,
  Offline,
  Bootloader,
  Dead,
}
export enum Verification {
  Required,
  Preferred,
  Discouraged,
}
export enum Verdict {
  Created,
  Asserted,
  Status,
  NoVerification,
  TooLarge,
  Lost,
}
export class Call {
  static create(
    hash: Bytes,
    rpId: string,
    rpName: string,
    userId: Bytes,
    userName: string,
    displayName: string,
    algorithms: Int32Array,
    discoverable: boolean,
    verification: Verification,
  ): Call
  static get(hash: Bytes, rpId: string, verification: Verification): Call
  cred_blob(cred: Bytes): void
  prf(salts: Bytes, iv: Bytes): void
  large_blob(op: string, compressed: Bytes, size: number, nonce: Bytes): void
  list(credential: Bytes): void
}
export interface Outcome {
  free(): void
  supported(): boolean
  written(index: number): boolean | undefined
  original_size(index: number): number | undefined
  blob(index: number): Bytes | undefined
  prf(encrypted: Bytes, output: Bytes): void
  readonly verdict: Verdict
  readonly status: number
  readonly message: string
  readonly count: number
  attestation_object(attested: boolean): Bytes
  created(): { id: Bytes; auth_data: Bytes; algorithm: number; public_key?: Bytes }
  assertion(
    index: number,
  ): { credential: Bytes; auth_data: Bytes; signature: Bytes; user?: Bytes; user_name: string } | undefined
}
export class Board {
  constructor(rom: Bytes, image: Bytes, seed: Bytes, serial: Bytes, flash?: Bytes, fuses?: Uint32Array)
  readonly state: State
  readonly reason: string
  run(ms: number, steps: number): number
  press(x: number, y: number): void
  release(): void
  button(down: boolean): void
  power_cycle(): void
  frame(): Bytes | undefined
  start(call: Call, scalar: Bytes): void
  cancel(): void
  packet(): (import('../trace.ts').Packet & { free(): void }) | undefined
  outcome(): Outcome | undefined
  take_dirty(): Uint32Array
  sector(index: number): Bytes
  fuses(): Uint32Array
  burned(): Uint32Array | undefined
  free(): void
}
