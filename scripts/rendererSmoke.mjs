// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'

import { checkGameBar } from './gameBarSmoke.mjs'
import { checkMicrophone } from './microphoneSmoke.mjs'

const { chromium } = await import(pathToFileURL(resolve(process.env.BROWSER_TEST_DIR, 'node_modules/playwright/index.mjs')))
const evidence = resolve('renderer-smoke-results')
await mkdir(evidence, { recursive: true })
const server = await createServer({
  configFile: false,
  appType: 'custom',
  optimizeDeps: { entries: ['scripts/rendererSmoke.entry.ts'] },
  resolve: { alias: { '@Framework': resolve('src/vendor/easy-live2d/Framework'), '@': resolve('src') } },
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
})
server.middlewares.use('/renderer-smoke', (_request, response) => {
  response.setHeader('Content-Type', 'text/html')
  response.end('<html><body><script type="module" src="/scripts/rendererSmoke.entry.ts"></script></body></html>')
})
server.middlewares.use('/microphone-smoke', (_request, response) => {
  response.setHeader('Content-Type', 'text/html')
  response.end('<html><body></body></html>')
})
await server.listen()
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL, args: ['--use-fake-device-for-media-stream', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage()
const errors = []
page.on('pageerror', error => errors.push(String(error)))
try {
  await checkMicrophone(browser, server.resolvedUrls.local[0])
  await page.goto(`${server.resolvedUrls.local[0]}renderer-smoke`)
  await page.waitForFunction(() => typeof window.rendererSmoke === 'function')
  const { results, renderedFrame } = await page.evaluate(() => window.rendererSmoke())
  assert.equal(results.length, 10)
  assert.deepEqual(errors, [])
  await writeFile(resolve(evidence, 'rendered-model.png'), Buffer.from(renderedFrame.split(',')[1], 'base64'))
  await writeFile(resolve(evidence, 'results.json'), JSON.stringify({ backend: 'Chromium SwiftShader (functional smoke, not physical GPU/RAM benchmark)', results, errors }, null, 2))
  console.log(JSON.stringify(results))
  await checkGameBar(browser, evidence)
} finally {
  await page.screenshot({ path: resolve(evidence, 'final-page.png') })
  await writeFile(resolve(evidence, 'errors.json'), JSON.stringify(errors, null, 2))
  await browser.close()
  await server.close()
}
