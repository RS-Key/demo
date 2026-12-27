// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { spawn } from 'node:child_process'

// These checks only read the sources. The build waits for all three to exit.
for (const task of ['lint', 'typecheck', 'test']) {
  const child = spawn(process.execPath, ['--run', task], { stdio: 'inherit' })
  child.once('close', (code, signal) => {
    if (code === 0) return
    console.error(`${task} failed (${signal ?? code})`)
    process.exitCode = 1
  })
}
