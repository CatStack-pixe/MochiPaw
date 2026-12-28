// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// eslint-disable-next-line test/no-import-node-test -- Vitest is not installed; this test runs through tsx's Node test runner.
import { describe, it } from 'node:test'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

describe('Game Bar widget page markup', () => {
  const html = read('src/gamebar/index.html')

  it('shows the pet without toolbars, native labels or status text', () => {
    assert.match(html, /<canvas\b[^>]*>\s*<\/canvas>/)
    assert.doesNotMatch(html, /<(?:button|output)\b|class="controls"|id="status"/)
    const page = read('windows/gamebar-widget/MainPage.xaml')
    assert.match(page, /<controls:WebView2\b/)
    assert.doesNotMatch(page, /<(?:TextBlock|Button|Border)\b/)
    assert.doesNotMatch(read('windows/gamebar-widget/MainPage.xaml.cs'), /StatusText|TargetText|set-controls-visible/)
  })

  it('draws the model background under the Live2D canvas, like the desktop pet', () => {
    // The desk, keyboard and gamepad are resources/background.png, not part of the
    // Live2D model; without this layer the area under the cat is empty.
    const stage = html.match(/<div id="stage">([\s\S]*?)<\/div>/)
    assert.ok(stage, 'expected the #stage container')
    const backgroundAt = stage[1].indexOf('id="background"')
    assert.ok(backgroundAt >= 0, 'expected the background image inside #stage')
    assert.ok(backgroundAt < stage[1].indexOf('id="pet"'), 'background must be below the canvas')
    assert.match(read('src/gamebar/main.ts'), /new URL\('resources\/background\.png', modelBaseUrl\)/)
  })
})

describe('Game Bar widget manifest', () => {
  const manifest = read('windows/gamebar-widget/Package.appxmanifest')

  it('hosts the overlay app service in-process', () => {
    // An out-of-process EntryPoint needs a Windows Runtime Component; with a class
    // in the app itself, activation fails with 0x80270254 and connections report
    // AppUnavailable. App.OnBackgroundActivated serves the connection instead.
    const extension = manifest.match(/<uap:Extension\s+Category="windows\.appService"[^>]*>/)
    assert.ok(extension, 'expected the overlay app service extension')
    assert.doesNotMatch(extension[0], /EntryPoint=/)
    assert.match(manifest, /<uap:AppService Name="com\.catstack\.mochipaw\.overlay"/)
  })

  it('activates the widget before starting a console-free bridge', () => {
    const app = read('windows/gamebar-widget/App.xaml.cs')
    const project = read('windows/gamebar-widget/Bridge/MochiPaw.GameBarBridge.csproj')
    const activation = app.indexOf('Window.Current.Activate()')
    const launch = app.indexOf('await FullTrustProcessLauncher.LaunchFullTrustProcessForCurrentAppAsync')
    assert.ok(activation >= 0 && activation < launch)
    assert.match(project, /<OutputType>WinExe<\/OutputType>/)
  })

  it('handles background activation in the app class', () => {
    const app = read('windows/gamebar-widget/App.xaml.cs')
    assert.match(app, /override void OnBackgroundActivated\(BackgroundActivatedEventArgs args\)/)
    assert.match(app, /new GameBarOverlayService\(\)\.Run\(args\.TaskInstance\)/)
  })
})

describe('Game Bar desktop handoff', () => {
  const main = read('src/pages/main/index.vue')

  it('restores desktop validation before committing an imported model', () => {
    const resume = main.indexOf('if (!widgetModelId(targetModel)) applyGamebarRendererHandoff(false)')
    const select = main.indexOf('modelStore.currentModel = targetModel')
    const load = main.indexOf('await loadModel(targetModel')
    assert.ok(resume >= 0 && resume < select && select < load)
  })

  it('keeps the widget heartbeat independent of hidden WebView timers', () => {
    const native = read('src-tauri/src/plugins/window/src/commands/windows.rs')
    assert.ok(native.includes('spawn(monitor_widget('))
    assert.ok(native.includes('poller.abort()'))
    assert.doesNotMatch(main, /pollOverlayState|overlayStateTimer/)
  })
})
