// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test -- Vitest is not installed; this test runs through tsx's Node test runner.
import test from 'node:test'

import type { MicrophoneStatus } from './microphone'

import { createMicrophone, mouthLevel, normalizeMicrophoneSettings } from './microphone'

test('microphone tuning clamps persisted values and rejects invalid data', () => {
  assert.deepEqual(normalizeMicrophoneSettings({ sensitivity: 110, threshold: -4, smoothing: Number.NaN }), {
    sensitivity: 30,
    threshold: 0,
    smoothing: 75,
  })
  assert.deepEqual(normalizeMicrophoneSettings(null), { sensitivity: 10, threshold: 1, smoothing: 75 })
})

test('mouth movement uses RMS with a noise gate and independent smoothing time', () => {
  const settings = { sensitivity: 8, threshold: 1, smoothing: 0 }
  assert.equal(mouthLevel(new Float32Array([0.005]), settings, 0, 10), 0)
  const samples = new Float32Array([0.25, -0.25])
  assert.equal(mouthLevel(samples, settings, 0, 10), 1)
  settings.smoothing = 100
  const half = mouthLevel(samples, settings, 0, 50)
  assert.ok(half > 0 && half < 1)
  assert.ok(Math.abs(mouthLevel(samples, settings, half, 50) - mouthLevel(samples, settings, 0, 100)) < 1e-6)
})

function fixture() {
  const states: MicrophoneStatus[] = []
  let source: (() => number) | undefined
  const calls = { requests: 0, stops: 0, closes: 0 }
  const track = Object.assign(new EventTarget(), {
    readyState: 'live',
    stop() {
      calls.stops++
    },
  })
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream
  const audio = {
    state: 'running',
    createAnalyser: () => ({ getFloatTimeDomainData(samples: Float32Array) {
      samples.fill(0.5)
    } }),
    createMediaStreamSource: () => ({ connect() {} }),
    async close() {
      calls.closes++
    },
  }
  const adapter = {
    async request() {
      calls.requests++
      return stream
    },
    createContext: () => audio as unknown as AudioContext,
    setSource: (sample?: () => number) => {
      source = sample
    },
    settings: normalizeMicrophoneSettings({ smoothing: 0 }),
    onStatus: (next: MicrophoneStatus) => states.push(next),
  }
  const mic = createMicrophone(adapter)
  return { mic, adapter, track, states, calls, audio, level: () => source?.() }
}

test('capture requires a start request, shares one stream and releases its mouth input on stop', async () => {
  const { mic, calls, level, states } = fixture()
  assert.equal(mic.status, 'off')
  assert.equal(calls.requests, 0)
  await Promise.all([mic.start(), mic.start()])
  assert.equal(level(), 1)
  mic.stop()
  assert.equal(level(), undefined)
  assert.deepEqual(states, ['requesting', 'active', 'off'])
  assert.deepEqual(calls, { requests: 1, stops: 1, closes: 1 })
})

test('stopping during the permission prompt disposes the late stream without sampling', async () => {
  const { mic, calls, level, states } = fixture()
  const starting = mic.start()
  mic.stop()
  await starting
  assert.equal(level(), undefined)
  assert.deepEqual(states, ['requesting', 'off'])
  assert.deepEqual(calls, { requests: 1, stops: 1, closes: 0 })
})

test('permission denial is distinct from an absent input device, and does not retry automatically', async () => {
  for (const [name, expected] of [['NotAllowedError', 'denied'], ['NotFoundError', 'unavailable']]) {
    const { mic, adapter, states } = fixture()
    adapter.request = async () => {
      throw new DOMException('failed', name)
    }
    await mic.start()
    assert.deepEqual(states, ['requesting', expected])
  }
})

test('an unplugged device releases the context and stops model sampling', async () => {
  const { mic, track, calls, level } = fixture()
  await mic.start()
  track.dispatchEvent(new Event('ended'))
  assert.equal(mic.status, 'unavailable')
  assert.equal(level(), undefined)
  assert.deepEqual(calls, { requests: 1, stops: 1, closes: 1 })
})

test('a failed sample stops capture instead of breaking model rendering', async () => {
  const { mic, audio, calls, level } = fixture()
  audio.createAnalyser = () => ({ getFloatTimeDomainData() {
    throw new Error('input disconnected')
  } })
  await mic.start()
  assert.equal(level(), 0)
  assert.equal(mic.status, 'unavailable')
  assert.equal(level(), undefined)
  assert.deepEqual(calls, { requests: 1, stops: 1, closes: 1 })
})

test('a failed audio graph closes the acquired stream', async () => {
  const { mic, adapter, calls } = fixture()
  adapter.createContext = () => {
    throw new Error('cannot create context')
  }
  await mic.start()
  assert.equal(mic.status, 'unavailable')
  assert.deepEqual(calls, { requests: 1, stops: 1, closes: 0 })
})
