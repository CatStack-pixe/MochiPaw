// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test -- Vitest is not installed; this test runs through tsx's Node test runner.
import test from 'node:test'

import { restoreHeldGamepadInputs } from './gamepadRestore'

test('rebuilding the model restores held controls and both stick hands', () => {
  const applied: unknown[] = []
  const sticks = { left: { x: -0.5, y: 0, pressed: false }, right: { x: 0, y: 1, pressed: true } }
  restoreHeldGamepadInputs(new Set(['South', 'DPadUp']), sticks, {
    press: name => applied.push(name),
    axis: (id, value) => applied.push([id, value]),
    show: id => applied.push(id),
  })
  assert.deepEqual(applied, [
    'South',
    'DPadUp',
    ['CatParamStickLX', -0.5],
    'CatParamStickShowLeftHand',
    ['CatParamStickRY', 1],
    'CatParamStickRightDown',
    'CatParamStickShowRightHand',
  ])
})

test('controls released during loading do not override the new model', () => {
  const buttons = new Set(['East'])
  const neutral = { x: 0, y: 0, pressed: false }
  buttons.delete('East')
  const unexpected = () => assert.fail('a released control was replayed')
  restoreHeldGamepadInputs(buttons, { left: neutral, right: neutral }, { press: unexpected, axis: unexpected, show: unexpected })
})
