// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.ts',
  workers: 1,
  timeout: 30000,
  use: {
    baseURL: 'http://localhost:4822',
    browserName: 'chromium',
    channel: process.env.CHROME_CHANNEL,
    // The board needs WebGL, and a test machine may have no graphics card.
    launchOptions: {
      args: ['--no-proxy-server', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    },
  },
  webServer: {
    command: 'node scripts.mjs preview',
    port: 4822,
    env: { PORT: '4822' },
    reuseExistingServer: false,
  },
})
