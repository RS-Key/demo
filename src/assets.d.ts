// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

declare module '*.gz' {
  const data: Uint8Array<ArrayBuffer>
  export default data
}
declare module '*.wasm' {
  const url: string
  export default url
}
declare module '*.bin' {
  const url: string
  export default url
}
/** The address of the built emulator.worker.ts. */
declare const EMULATOR_WORKER: string
