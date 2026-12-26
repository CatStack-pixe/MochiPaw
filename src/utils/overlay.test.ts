// SPDX-FileCopyrightText: 2026 InfinityCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test -- Node's built-in test runner is used.
import test from 'node:test'

import { clampOverlayRefreshRate, isOverlayFrameDue, normalizeOverlayBackend, overlaySessionArgs, resolveOverlayFPS, widgetModelId } from './overlay'

test('normalizes the persisted overlay backend without discarding Game Bar selection', () => {
  assert.equal(normalizeOverlayBackend('gamebar'), 'gamebar')
  assert.equal(normalizeOverlayBackend('desktop'), 'desktop')
  assert.equal(normalizeOverlayBackend('unknown'), 'desktop')
})

test('clamps invalid and extreme display refresh rates', () => {
  assert.equal(clampOverlayRefreshRate(undefined), 60)
  assert.equal(clampOverlayRefreshRate(30), 30)
  assert.equal(clampOverlayRefreshRate(144), 144)
  assert.equal(clampOverlayRefreshRate(1000), 240)
})

test('never exceeds the selected overlay target', () => {
  assert.equal(resolveOverlayFPS(120, 60), 60)
  assert.equal(resolveOverlayFPS(90, 60), 60)
  assert.equal(resolveOverlayFPS(60, 144), 60)
})

test('allows the first frame and throttles subsequent frames', () => {
  assert.equal(isOverlayFrameDue(undefined, 0, 120), true)
  assert.equal(isOverlayFrameDue(0, 4, 120), false)
  assert.equal(isOverlayFrameDue(0, 9, 120), true)
})

test('sends a single config object with the Rust targetFps spelling', () => {
  for (const targetFPS of [60, 90, 120] as const) {
    const session = { enabled: true, backend: 'gamebar' as const, modelId: 'keyboard', processes: ['game.exe'], passThrough: true }
    assert.deepEqual(overlaySessionArgs({ ...session, targetFPS }), {
      config: { ...session, targetFps: targetFPS },
    })
  }
})

test('a custom model cannot be replaced by a widget preset with the same mode', () => {
  assert.equal(widgetModelId({ isPreset: true, mode: 'keyboard' }), 'keyboard')
  assert.equal(widgetModelId({ isPreset: false, mode: 'keyboard' }), undefined)
  assert.equal(widgetModelId(), undefined)
})
