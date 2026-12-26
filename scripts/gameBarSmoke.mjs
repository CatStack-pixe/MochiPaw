// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import assert from 'node:assert/strict'
import { resolve, sep } from 'node:path'

// Serve the built page and the same three preset directories as the UWP host.
// Mock only the WebView2 message channel. Rendering uses the real Pixi ticker.
export async function checkGameBar(browser, evidence) {
  const page = await browser.newPage({ viewport: { width: 700, height: 460 } })
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  await page.route('https://mochipaw.local/**', async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(1))
    const preset = path.startsWith('gamebar-assets/models/')
    const root = resolve(preset ? 'src-tauri/assets' : 'dist')
    const file = resolve(root, preset ? path.slice('gamebar-assets/'.length) : path)
    if (!file.startsWith(root + sep) || path === 'favicon.ico') return route.abort()
    await route.fulfill({ path: file })
  })
  await page.addInitScript(() => {
    window.widgetEvents = []
    window.chrome ??= {}
    window.chrome.webview = {
      postMessage: message => window.widgetEvents.push(message),
      addEventListener: (name, listener) => window.addEventListener('host-message', listener),
    }
  })
  const post = data => page.evaluate((data) => {
    window.dispatchEvent(new MessageEvent('host-message', { data }))
  }, data)
  try {
    await page.goto('https://mochipaw.local/src/gamebar/index.html')
    await page.waitForFunction(() => window.widgetEvents.some(e => e.type === 'widget-ready'))
    await post({ type: 'set-visible', visible: true })
    for (const [modelId, targetFPS] of [['standard', 60], ['keyboard', 90], ['gamepad', 120]]) {
      await post({ type: 'set-overlay-fps', targetFPS })
      await post({ type: 'set-model', modelId })
      await page.waitForFunction(({ modelId, targetFPS }) => {
        const events = window.widgetEvents
        const background = document.querySelector('#background')
        return events.some(e => e.type === 'render-heartbeat' && e.modelId === modelId && e.frames > 0)
          && events.some(e => e.type === 'fps-stat' && e.targetFPS === targetFPS)
          && !background.hidden && background.naturalWidth > 0 && background.src.includes(`/${modelId}/`)
      }, { modelId, targetFPS })
      await page.screenshot({ path: resolve(evidence, `widget-${modelId}.png`) })
    }
    await post({ type: 'set-visible', visible: false })
    const count = await page.evaluate(() => window.widgetEvents.length)
    await page.waitForTimeout(850)
    assert.equal(await page.evaluate(() => window.widgetEvents.length), count)
    await post({ type: 'set-visible', visible: true })
    await page.waitForFunction(n => window.widgetEvents.slice(n).some(e => e.type === 'render-heartbeat'), count)
    await page.evaluate(() => document.querySelector('#pet').dispatchEvent(new Event('webglcontextlost')))
    await page.waitForFunction(() => window.widgetEvents.at(-1).type === 'render-failed')
    assert.deepEqual(errors, [])
    console.log('Game Bar passed for all three presets, pause/resume and context loss')
  } finally {
    await page.close()
  }
}
