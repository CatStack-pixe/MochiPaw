// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test -- Tests use the Node test runner.
import test from 'node:test'

import { OverlayInput, resourceLayers } from './overlayInput'

const appearance = {
  mirror: true,
  opacity: 80,
  radius: 10,
  hideOnHover: true,
  hideOnHoverDelay: 1,
  smoothing: 50,
  motionSound: false,
}

test('Game Bar sends only relative packaged resource names', () => {
  assert.deepEqual(resourceLayers([
    'C:\\pet\\resources\\left-keys\\KeyA.png',
    '/pet/resources/faces/Smile.png',
    'C:/pet/resources/left-keys/../../file.png',
    '/pet/resources/other/secret.png',
  ]), ['left-keys/KeyA.png', 'faces/Smile.png'])
})

test('a short mouse click or key tap is delivered once and then released', () => {
  const input = new OverlayInput()
  input.parameter('ParamMouseLeftDown', true)
  input.parameter('ParamMouseLeftDown', false)
  input.highlight(['C:/models/resources/left-keys/KeyA.png'])
  const pressed = input.snapshot('standard', [], appearance)
  assert.equal(pressed.params.ParamMouseLeftDown, 1)
  assert.deepEqual(pressed.layers, ['left-keys/KeyA.png'])
  const released = input.snapshot('standard', [], appearance)
  assert.equal(released.params.ParamMouseLeftDown, 0)
  assert.deepEqual(released.layers, [])
})

test('stick values, look, lip level and motion state survive an idle tick', () => {
  const input = new OverlayInput()
  input.look = [0.25, 0.75]
  input.parameter('CatParamStickLX', -0.5)
  input.sample = () => 0.25
  input.play('Idle', 2)
  input.expression = 1
  const state = input.snapshot('gamepad', [], appearance)
  assert.deepEqual(state, input.snapshot('gamepad', [], appearance))
  assert.equal(state.params.CatParamStickLX, -0.5)
  assert.equal(state.mouth, 0.25)
  assert.equal(state.appearance.mirror, true)
  assert.deepEqual(state.look, [0.25, 0.75])
  input.play('Idle', 2)
  assert.notEqual(state.motion?.seq, input.snapshot('gamepad', [], appearance).motion?.seq)
})
