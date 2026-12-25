// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { type Bytes, type Dict, check, join, sha256, utf } from './bytes.ts'
import { parseAuth } from './protocol.ts'

type Inputs = AuthenticationExtensionsClientInputs & { credBlob?: BufferSource; getCredBlob?: boolean }
export interface InputsForKey {
  salts?: Bytes
  cred?: Bytes
  large?: { op: 'required' | 'preferred' | 'read' | 'write'; compressed?: Bytes; size?: number }
}
function copy(value: BufferSource) {
  return value instanceof ArrayBuffer
    ? new Uint8Array(value.slice(0))
    : new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice()
}
const salt = (data: BufferSource) => sha256(join(utf('WebAuthn PRF\0'), copy(data)))

export async function inputs(x: Inputs = {}): Promise<InputsForKey> {
  const request: InputsForKey = {}
  if (x.credBlob) request.cred = copy(x.credBlob)
  if (x.getCredBlob) request.cred = new Uint8Array()
  if (x.prf || x.hmacCreateSecret) {
    const ev = x.prf?.eval
    request.salts = ev
      ? join(await salt(ev.first), ev.second ? await salt(ev.second) : new Uint8Array())
      : new Uint8Array()
  }
  const b = x.largeBlob
  if (b?.write) {
    const raw = copy(b.write)
    const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))
    request.large = {
      op: 'write',
      size: raw.length,
      compressed: new Uint8Array(await new Response(stream).arrayBuffer()),
    }
  } else if (b?.read) request.large = { op: 'read' }
  else if (b?.support === 'preferred' || b?.support === 'required') request.large = { op: b.support }
  return request
}

async function unpack(data: Bytes, size?: number) {
  check(size !== undefined && size <= 65536, 'Invalid large blob size')
  const output = new Uint8Array(size)
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  let at = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      check(at + chunk.value.length <= size, 'Large blob exceeds declared size')
      output.set(chunk.value, at)
      at += chunk.value.length
    }
    check(at === size, 'Incomplete large blob')
    return output.buffer
  } finally {
    await reader.cancel()
  }
}

export interface Outputs {
  prf?: Bytes
  supported?: boolean
  written?: boolean
  blob?: Bytes
  originalSize?: number
}
export async function outputs(
  x: Inputs = {},
  auth: Bytes,
  o: Outputs = {},
  create: boolean,
): Promise<Dict> {
  const ext: Dict = {}
  if (!x.prf && !x.hmacCreateSecret && !x.getCredBlob && !x.credBlob && !x.largeBlob) return ext
  const device = parseAuth(auth).extensions
  const cred = device?.get('credBlob')
  if (x.getCredBlob && cred instanceof Uint8Array) ext.getCredBlob = cred.buffer
  if (x.credBlob && typeof cred === 'boolean') ext.credBlob = cred
  const enabled = device?.get('hmac-secret') === true
  if (create && x.hmacCreateSecret) ext.hmacCreateSecret = enabled
  if (x.prf) {
    const prf: Dict = create ? { enabled } : {}
    if (o.prf) {
      const first = o.prf.slice(0, 32).buffer
      prf.results = o.prf.length === 64 ? { first, second: o.prf.slice(32).buffer } : { first }
      o.prf.fill(0)
    }
    ext.prf = prf
  }
  if (x.largeBlob) {
    if (create) {
      if (x.largeBlob.support === 'required' && !o.supported)
        throw new DOMException('Large blob storage is unavailable.', 'NotSupportedError')
      ext.largeBlob = { supported: !!o.supported }
    } else if (x.largeBlob.read)
      ext.largeBlob = { blob: o.blob ? await unpack(o.blob, o.originalSize) : null }
    else if (x.largeBlob.write) ext.largeBlob = { written: o.written ?? false }
  }
  return ext
}
