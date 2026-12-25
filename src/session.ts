// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { type Dict, object } from './bytes.ts'
import { traces, type Packet, type Trace } from './trace.ts'
import { emulator } from './device.ts'
import type { RequestInfo } from './request.ts'
import { all, insert, reserve, update } from './storage.ts'
import { type Report, type ResponseData, unpack, verify } from './verify.ts'

export interface Problem {
  name: string
  message: string
  explanation: string
}
export type Operation = (
  | { imported?: false; req: RequestInfo }
  | {
      imported: true
      req: Pick<RequestInfo, 'kind' | 'raw' | 'offered'> & { rp?: never; uv?: never; mediation?: never }
    }
) & {
  time: string
  res?: ResponseData
  report?: Report
  error?: Problem
  secret?: unknown
  /** The firmware of the emulated key that got the request. */
  emulator?: string
  packets?: Packet[]
  truncated?: boolean
}
export function explain(err: unknown): Problem {
  const e = err instanceof Error || err instanceof DOMException ? err : new Error(String(err))
  const causes: Record<string, string> = {
    NotAllowedError:
      'The prompt may have been dismissed, timed out or found no matching credential. Check the RP ID, key and selection filters.',
    NotSupportedError:
      'The browser, OS or key may not support this combination. Try ES256 and fewer extensions.',
    InvalidStateError: 'Check for an excluded credential already on this authenticator.',
    SecurityError: 'Check HTTPS, the RP ID, top-level origin and browser permissions.',
    ConstraintError:
      'The selected authenticator may not meet the resident key or verification policy. For local imports, check for duplicate IDs.',
    AbortError: 'The operation was stopped before it finished.',
    TimeoutError: 'The playground deadline expired. Increase the timeout and retry.',
    TypeError: 'Check field types, Base64URL values and browser support for the requested options.',
    QuotaExceededError: 'Browser storage is full. Export your test data before removing any records.',
  }
  return {
    name: e.name,
    message: e.message,
    explanation:
      causes[e.name] ?? 'Review the request and browser diagnostics. No further cause was reported.',
  }
}
/** The emulated key is slower than a real one, and a person must read its display. */
const EMULATOR_TIMEOUT_MS = 120_000
let active: AbortController | undefined
export const busy = () => !!active
export function cancel() {
  active?.abort(new DOMException('Cancelled in the playground.', 'AbortError'))
}
export async function ceremony(req: RequestInfo, live?: Trace): Promise<Operation> {
  if (active) throw Error('An operation is already running.')
  const controller = new AbortController()
  active = controller
  const signal = controller.signal
  const emulated = emulator.active
  const op: Operation = { time: new Date().toISOString(), req }
  const timer = setTimeout(
    () => controller.abort(new DOMException('Deadline reached.', 'TimeoutError')),
    emulated ? Math.max(req.timeout, EMULATOR_TIMEOUT_MS) : req.timeout,
  )
  try {
    if (!globalThis.isSecureContext || !globalThis.PublicKeyCredential || !navigator.credentials)
      throw new DOMException('WebAuthn needs HTTPS or localhost and a compatible browser.', 'SecurityError')
    if (window.top !== window.self)
      throw new DOMException('Open the playground directly in a tab.', 'SecurityError')
    const stopped = new Promise<never>((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
    )
    await Promise.race([reserve(req.challenge), stopped])
    signal.throwIfAborted()
    if (emulated) {
      const packets: Packet[] = []
      op.packets = packets
      traces.set(signal, (p) => {
        if (packets.length >= 128) {
          op.truncated = true
          return
        }
        packets.push(p)
        live?.(p)
      })
    }
    const call =
      req.kind === 'create'
        ? navigator.credentials.create({
            publicKey: req.options as unknown as PublicKeyCredentialCreationOptions,
            signal,
          })
        : navigator.credentials.get({
            publicKey: req.options as unknown as PublicKeyCredentialRequestOptions,
            mediation: req.mediation,
            signal,
          })
    const result = await Promise.race([call, stopped])
    clearTimeout(timer)
    signal.throwIfAborted()
    if (!(result instanceof PublicKeyCredential))
      throw new DOMException('No public key credential returned.', 'NotAllowedError')
    op.res = unpack(result)
    const prf = op.res.extensions.prf
    if (object(prf) && prf.results) {
      op.secret = prf.results
      op.res.extensions.prf = { ...prf, results: '[hidden]' }
    }
    op.report = await verify(req, op.res, location.origin, await all())
    if (op.report.record) {
      if (req.kind === 'create') await insert([op.report.record])
      else await update(op.report.record)
    }
  } catch (e) {
    op.error = explain(signal.aborted ? signal.reason : e)
  } finally {
    // The version is known only after the download.
    traces.delete(signal)
    if (emulated) op.emulator = emulator.version
    clearTimeout(timer)
    active = undefined
  }
  return op
}
export function rawResponse(r: ResponseData) {
  const { id, rawId, type, attachment, extensions, transports, ...response } = r
  return {
    id,
    rawId,
    type,
    authenticatorAttachment: attachment,
    clientExtensionResults: extensions,
    response: { ...response, ...(r.attestationObject ? { transports } : {}) },
  }
}
export function diagnosticReport(env: Dict, operations: Operation[]) {
  return {
    format: 'rskey-diagnostics-v1',
    environment: env,
    operations: operations
      .filter((op) => !op.imported)
      .map(({ req, res, report, error, emulator }) => ({
        kind: req.kind,
        mediation: req.mediation,
        algorithmsRequested: req.offered,
        verification: req.uv,
        extensionInputs: Object.keys(req.raw.extensions ?? {}),
        extensionOutputs: Object.keys(res?.extensions ?? {}),
        emulator,
        attachment: res?.attachment,
        returnedAlgorithm: report?.algorithm,
        flags: report?.auth?.flags,
        format: report?.att?.fmt,
        result: error ? 'Error' : report?.result,
        error: error?.name,
        checks: report?.checks.map(({ name, status }) => ({ name, status })),
      })),
  }
}
