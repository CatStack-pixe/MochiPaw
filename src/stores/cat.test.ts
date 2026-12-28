// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test -- Vitest is not installed; this test runs through tsx's Node test runner.
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'

import { useCatStore } from './cat'

function createStore() {
  setActivePinia(createPinia())
  return useCatStore()
}

test('Game Bar is opt-in and has no process list or backend selector', () => {
  const store = createStore()
  store.init()
  assert.deepEqual(store.overlay, { enabled: false, targetFPS: 60 })
  assert.equal('gameMode' in store.window, false)
})

test('old desktop settings do not opt users into Game Bar', () => {
  const store = createStore()
  store.migrated = true
  Object.assign(store.overlay, { enabled: true, backend: 'desktop', targetFPS: 90 })
  Object.assign(store.window, { gameMode: { enabled: true, processes: ['game.exe'] }, opacity: 75 })
  store.init()
  assert.deepEqual(store.overlay, { enabled: false, targetFPS: 90 })
  assert.equal('gameMode' in store.window, false)
  assert.equal(store.window.opacity, 75)
})

test('existing Game Bar sessions survive migration and future startups', () => {
  const store = createStore()
  Object.assign(store.overlay, { enabled: true, backend: 'gamebar', targetFPS: 120 })
  store.init()
  assert.deepEqual(store.overlay, { enabled: true, targetFPS: 120 })
  store.init()
  assert.deepEqual(store.overlay, { enabled: true, targetFPS: 120 })
})
