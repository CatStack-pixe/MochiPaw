// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import assert from 'node:assert/strict'
import { resolve, sep } from 'node:path'

// Serve the built page and the same three preset directories as the UWP host.
// Mock only the WebView2 message channel. Rendering uses the real Pixi ticker.
export async function checkGameBar(browser, evidence) {
  const page = await browser.newPage({ viewport: { width: 700, height: 460 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.stack ?? String(error)))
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
    assert.equal(await page.locator('button, output, .controls, #status').count(), 0)
    const appearance = { mirror: true, opacity: 75, radius: 12, hideOnHover: true, hideOnHoverDelay: 0, smoothing: 0, motionSound: false }
    const checkInputCycle = async (modelId, phase) => {
      const gamepad = modelId === 'gamepad'
      const layer = gamepad ? 'right-keys/South.png' : 'left-keys/KeyA.png'
      const params = gamepad
        ? { CatParamStickLX: -0.8, CatParamStickShowLeftHand: 1 }
        : { CatParamLeftHandDown: 1, ParamMouseLeftDown: 1 }
      const released = Object.fromEntries(Object.keys(params).map(key => [key, 0]))
      const pressed = { modelId, params, layers: [layer], appearance, hovered: false }
      const send = frame => post({ type: 'desktop-input', frame })
      const expectStage = async (step, key, opacity, mirrored = true) => {
        try {
          await page.waitForFunction(({ key, opacity, mirrored }) => {
            const stage = document.querySelector('#stage')
            if (!stage || stage.classList.contains('mirrored') !== mirrored
              || getComputedStyle(stage).opacity !== opacity) return false
            const images = stage.querySelectorAll('.pressed-key')
            return key
              ? images.length === 1 && images[0].naturalWidth > 0 && images[0].src.endsWith(key)
              : images.length === 0
          }, { key, opacity, mirrored }, { timeout: 5000 })
        } catch (cause) {
          throw new Error(`Game Bar ${modelId} (${phase}): ${step}`, { cause })
        }
      }

      // Release without a reset. A disconnect must not mask a stuck highlight.
      await send(pressed)
      await expectStage('press', layer, '0.75')
      await send({ ...pressed, params: released, layers: [] })
      await expectStage('release', null, '0.75')

      // The host reports hover even when the pinned widget is click-through.
      await send({ ...pressed, hovered: true })
      await expectStage('hover enter', layer, '0')
      await send(pressed)
      await expectStage('hover leave', layer, '0.75')

      // Disconnect while pressed and hidden, then replay the exact same input.
      await send({ ...pressed, hovered: true })
      await expectStage('hover before reset', layer, '0')
      await send({})
      await expectStage('reset while hovered', null, '1', false)
      await send(pressed)
      await expectStage('first input after reset', layer, '0.75')
      // Non-finite values become null in JSON. Check before any explicit reset.
      const invalid = Object.fromEntries(Object.keys(params).map(key => [key, null]))
      await send({ ...pressed, params: invalid })
      await expectStage('invalid parameter reset', null, '1', false)
    }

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

      const layer = modelId === 'gamepad' ? 'right-keys/South.png' : 'left-keys/KeyA.png'
      const params = modelId === 'gamepad'
        ? { CatParamStickLX: -0.8, CatParamStickShowLeftHand: 1 }
        : { CatParamLeftHandDown: 1, ParamMouseLeftDown: 1 }
      await post({ type: 'desktop-input', frame: { modelId, params, look: [0.9, 0.3], layers: [layer, '../invalid.png'], appearance } })
      await page.waitForFunction((layer) => {
        const stage = document.querySelector('#stage')
        const images = stage.querySelectorAll('.pressed-key')
        return stage.classList.contains('mirrored') && stage.style.borderRadius === '12%'
          && images.length === 1 && images[0].naturalWidth > 0 && images[0].src.endsWith(layer)
      }, layer)
      await page.mouse.move(350, 230)
      await page.waitForFunction(() => getComputedStyle(document.querySelector('#stage')).opacity === '0')
      await page.mouse.move(0, 0)
      await page.waitForFunction(() => getComputedStyle(document.querySelector('#stage')).opacity === '0.75')
      await page.screenshot({ path: resolve(evidence, `widget-${modelId}-input.png`) })
      await post({ type: 'desktop-input', frame: { modelId, params, layers: [layer], appearance, hovered: true } })
      await page.waitForFunction(() => getComputedStyle(document.querySelector('#stage')).opacity === '0')
      await post({ type: 'desktop-input', frame: { modelId, appearance, layers: [null], params, look: {} } })
      await post({ type: 'desktop-input', frame: {} })
      await page.waitForFunction(() => !document.querySelector('.pressed-key, .mirrored')
        && getComputedStyle(document.querySelector('#stage')).opacity === '1')
      await checkInputCycle(modelId, 'preset')
    }
    await post({ type: 'set-visible', visible: false })
    const count = await page.evaluate(() => window.widgetEvents.length)
    await page.waitForTimeout(850)
    assert.equal(await page.evaluate(() => window.widgetEvents.length), count)
    await post({ type: 'set-visible', visible: true })
    await page.waitForFunction(n => window.widgetEvents.slice(n).some(e => e.type === 'render-heartbeat'), count)
    await checkInputCycle('gamepad', 'resume')
    await page.evaluate(() => {
      const canvas = document.querySelector('#pet')
      const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl')
      window.loss = gl.getExtension('WEBGL_lose_context')
      window.loss.loseContext()
    })
    await page.waitForFunction(() => window.widgetEvents.at(-1).type === 'render-failed')
    const failedCount = await page.evaluate(() => window.widgetEvents.length)
    await post({ type: 'set-visible', visible: true })
    await page.waitForTimeout(650)
    assert.equal(await page.evaluate(() => window.widgetEvents.length), failedCount)

    // The widget rebuilds its page on restore. Replay the host's settings
    // only once the new page is ready, as MainPage.xaml.cs does.
    await Promise.all([
      page.waitForEvent('domcontentloaded', { timeout: 10000 }),
      page.evaluate(() => window.loss.restoreContext()),
    ])
    await page.waitForFunction(() => window.widgetEvents.some(e => e.type === 'widget-ready'))
    await post({ type: 'set-visible', visible: true })
    await post({ type: 'set-overlay-fps', targetFPS: 120 })
    await post({ type: 'set-model', modelId: 'gamepad' })
    await page.waitForFunction(() => {
      const events = window.widgetEvents
      return events.some(e => e.type === 'render-heartbeat' && e.modelId === 'gamepad' && e.frames > 0)
        && events.some(e => e.type === 'fps-stat' && e.targetFPS === 120)
    })
    await checkInputCycle('gamepad', 'WebGL recovery')
    assert.deepEqual(errors, [])
    console.log('Game Bar passed for all three presets, pause/resume and WebGL recovery')
  } finally {
    await page.close()
  }
}
