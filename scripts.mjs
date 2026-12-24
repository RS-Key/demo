// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { build } from 'esbuild'
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { createHash } from 'node:crypto'

const mode = process.argv[2]
const fingerprint = (data) => createHash('sha256').update(data).digest('hex').slice(0, 12)

async function compile() {
  await rm('dist', { force: true, recursive: true })
  await mkdir('dist')
  await cp('static', 'dist', { recursive: true })
  await cp('LICENSE', 'dist/LICENSE.txt')
  const lock = JSON.parse(await readFile('package-lock.json', 'utf8'))
  const notices = []
  for (const [path, pkg] of Object.entries(lock.packages)) {
    if (!path || pkg.dev) continue
    const name = path.split('node_modules/').pop()
    const file = (await readdir(path)).find((f) => /^license(\.txt|\.md)?$/i.test(f))
    if (!file) throw Error('Missing license for ' + name)
    notices.push(name + ' ' + pkg.version + '\n' + (await readFile(path + '/' + file, 'utf8')))
  }
  await writeFile('dist/THIRD_PARTY_NOTICES.txt', notices.join('\n\n'))
  await build({
    entryPoints: ['src/app.ts', 'src/styles.css'],
    outdir: 'dist',
    entryNames: '[name]-[hash]',
    bundle: true,
    format: 'esm',
    splitting: true,
    platform: 'browser',
    target: 'es2022',
    minify: true,
    legalComments: 'eof',
    external: ['./assets/*', 'assets/*'],
  })
  let html = await readFile('index.html', 'utf8')
  for (const asset of await readdir('dist')) {
    if (asset.startsWith('app-')) html = html.replace('src/app.ts', asset)
    if (asset.startsWith('styles-')) html = html.replace('src/styles.css', asset)
  }
  const theme = await readFile('dist/theme.js')
  html = html.replace('src="theme.js"', 'src="theme.js?v=' + fingerprint(theme) + '"')
  await writeFile('dist/index.html', html)
}
if (mode !== 'preview') await compile()
if (mode === 'dev' || mode === 'preview') {
  const port = Number(process.env.PORT || 4821)
  const mime = {
    '.css': 'text/css',
    '.js': 'text/javascript',
    '.html': 'text/html',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
    '.woff2': 'font/woff2',
  }
  createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost')
      const file = resolve('dist', '.' + (url.pathname === '/' ? '/index.html' : url.pathname))
      if (!file.startsWith(resolve('dist') + sep)) throw Error('Outside dist')
      const data = await readFile(file)
      res.writeHead(200, {
        'Content-Type': mime[extname(file)] || 'text/plain',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      })
      res.end(data)
    } catch {
      res.writeHead(404).end('Not found')
    }
  }).listen(port, '127.0.0.1', () => console.log('http://localhost:' + port + '/'))
}
