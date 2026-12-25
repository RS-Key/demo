// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import assert from 'node:assert/strict'
import test from 'node:test'
import { firmwareName, requested } from '../src/device.ts'

test('the address selects a release or a preview build', () => {
  assert.deepEqual(requested('?release=v0.5.0'), { source: 'release', id: 'v0.5.0' })
  assert.deepEqual(requested('?release=v1.0.0-rc.1'), { source: 'release', id: 'v1.0.0-rc.1' })
  assert.deepEqual(requested('?preview=49474697139:1'), { source: 'preview', id: '49474697139:1' })
  assert.equal(firmwareName({ source: 'preview', id: '49474697139:1' }), 'build 49474697139')
  for (const bad of [
    '',
    '?release=',
    '?release=0.5.0',
    '?release=v0.5',
    '?release=v0.5.0/../x',
    '?release=<b>v0.5.0',
    '?release=v0.5.0%0A',
    '?preview=1',
    '?preview=1:1:1',
    '?preview=abc:1',
  ])
    assert.equal(requested(bad), undefined, bad)
})
