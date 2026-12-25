// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

// Display names only. Do not copy logos, claims about capabilities or trust data.
const { no, ...entries } = JSON.parse(await readFile(process.argv[2], 'utf8'))
assert(Number.isSafeInteger(no) && no > 0)
const models = Object.keys(entries)
  .sort()
  .map((id) => {
    assert.match(id, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)
    const name = (entries[id].friendlyNames['en-US'] ?? '').trim()
    assert(name.length <= 256 && !/[\p{Cc}\p{Bidi_Control}]/u.test(name))
    return [id, name || 'Unnamed authenticator']
  })
assert(models.length > 0)
await writeFile(
  'src/catalog.ts',
  `// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

// Display cache from https://c-mds.fidoalliance.org/ via catalog.mjs.
export const serial = ${no}
export const catalog = new Map<string,string>([
${models.map((row) => JSON.stringify(row) + ',').join('\n')}
])
`,
)
