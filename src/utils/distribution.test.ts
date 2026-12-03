// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test -- Vitest is not installed; this test runs through tsx's Node test runner.
import test from 'node:test'

import { isStorePackage, resetStorePackageCacheForTests } from './distribution'

test('only the Store install strategy marks a Store package', async () => {
  for (const [installStrategy, expected] of [['store', true], ['native', false], ['manual', false]] as const) {
    resetStorePackageCacheForTests()
    assert.equal(await isStorePackage(async () => ({ distribution: 'unknown', installStrategy })), expected)
  }
})

test('reads the capability once and retries after a failure', async () => {
  resetStorePackageCacheForTests()
  let reads = 0
  const failing = async () => {
    reads++
    throw new Error('backend unavailable')
  }
  assert.equal(await isStorePackage(failing), false)
  const store = async () => {
    reads++
    return { distribution: 'microsoft-store', installStrategy: 'store' } as const
  }
  assert.equal(await isStorePackage(store), true)
  assert.equal(await isStorePackage(store), true)
  assert.equal(reads, 2)
})
