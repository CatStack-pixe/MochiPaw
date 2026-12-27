// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test -- Vitest is not installed; this test runs through tsx's Node test runner.
import test from 'node:test'

import type { MicrophoneState, MicrophoneStatus } from './microphone'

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

type Device = Pick<MediaDeviceInfo, 'kind' | 'deviceId' | 'label'>

function fixture(enumerate?: () => Promise<Device[]>) {
  const requests: MediaStreamConstraints[] = []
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
    enumerate,
    async request(constraints: MediaStreamConstraints) {
      requests.push(constraints)
      calls.requests++
      return stream
    },
    createContext: () => audio as unknown as AudioContext,
    setSource: (sample?: () => number) => {
      source = sample
    },
    settings: normalizeMicrophoneSettings({ smoothing: 0 }),
    onStatus: (next: MicrophoneState) => states.push(next.status),
  }
  const mic = createMicrophone(adapter)
  return { mic, adapter, track, states, calls, requests, audio, level: () => source?.() }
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
  for (const [name, expected] of [['NotAllowedError', 'denied'], ['NotFoundError', 'unavailable'], ['NotSupportedError', 'unsupported']]) {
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
  assert.equal(mic.status, 'disconnected')
  assert.equal(level(), undefined)
  assert.deepEqual(calls, { requests: 1, stops: 1, closes: 1 })
})

const headset: Device = { kind: 'audioinput', deviceId: 'private-id', label: 'Headset' }

test('enumeration starts only after permission and exposes only unique audio inputs with temporary keys', async () => {
  let enumerations = 0
  const { mic, adapter } = fixture(async () => {
    enumerations++
    return [
      { ...headset, kind: 'videoinput', deviceId: 'camera' },
      { ...headset, kind: 'audiooutput', deviceId: 'speaker' },
      { ...headset, deviceId: 'default' },
      { ...headset, deviceId: '' },
      headset,
      headset,
    ]
  })
  await mic.refreshDevices()
  const request = adapter.request
  adapter.request = async () => {
    throw new DOMException('blocked', 'NotAllowedError')
  }
  await mic.start()
  assert.equal(enumerations, 0)
  adapter.request = request
  await mic.start()
  assert.equal(enumerations, 1)
  assert.deepEqual(mic.snapshot(), { status: 'active', selected: 0, inputs: [{ value: 1, label: 'Headset' }] })
  mic.stop()
  await mic.refreshDevices()
  assert.equal(enumerations, 1)
  assert.deepEqual(mic.snapshot(), { status: 'off', selected: 0, inputs: [] })
})

test('a device switch closes the first stream and requests only the chosen microphone', async () => {
  const { mic, calls, requests } = fixture(async () => [headset])
  await mic.start()
  const { value } = mic.snapshot().inputs[0]
  await mic.start(value)
  await mic.start(value)
  assert.equal(mic.snapshot().selected, value)
  assert.deepEqual(calls, { requests: 2, stops: 1, closes: 1 })
  assert.deepEqual(requests[1], { audio: { deviceId: { exact: headset.deviceId } }, video: false })
  mic.stop()
  await mic.start()
  await mic.start(value)
  assert.equal(mic.snapshot().selected, 0)
  assert.deepEqual(requests[2], { audio: true, video: false })
  assert.equal(calls.requests, 3)
  mic.stop()
})

test('a webview that ignores the selected device cannot silently route another input', async () => {
  const { mic, track, calls, level } = fixture(async () => [headset])
  await mic.start()
  Object.assign(track, { getSettings: () => ({ deviceId: 'other-id' }) })
  await mic.start(mic.snapshot().inputs[0].value)
  assert.equal(mic.status, 'disconnected')
  assert.equal(level(), undefined)
  assert.equal(calls.stops, 2)
})

test('hot unplug requires a manual retry and never silently switches inputs', async () => {
  let devices = [headset]
  const { mic, calls, requests, adapter } = fixture(async () => devices)
  await mic.start()
  await mic.start(mic.snapshot().inputs[0].value)
  devices = []
  await mic.refreshDevices()
  assert.equal(mic.status, 'disconnected')
  assert.equal(calls.stops, 2)
  devices = [headset]
  await mic.refreshDevices()
  assert.equal(calls.requests, 2)
  await mic.start()
  assert.equal(mic.status, 'active')
  assert.deepEqual(requests[2], requests[1])
  devices = []
  await mic.refreshDevices()
  const request = adapter.request
  adapter.request = async () => {
    throw new DOMException('gone', 'OverconstrainedError')
  }
  await mic.start()
  assert.equal(mic.status, 'disconnected')
  adapter.request = request
  await mic.start(0)
  assert.deepEqual(requests[3], { audio: true, video: false })
  assert.equal(mic.snapshot().selected, 0)
  mic.stop()
})

test('a slow enumeration cannot replace newer devices or revive capture after stop', async () => {
  const { mic, adapter } = fixture(async () => [headset])
  await mic.start()
  let resolve!: (devices: Device[]) => void
  const slow = () => new Promise<Device[]>((done) => {
    resolve = done
  })
  adapter.enumerate = slow
  const stale = mic.refreshDevices()
  adapter.enumerate = async () => [{ ...headset, deviceId: 'new-id', label: 'USB' }]
  await mic.refreshDevices()
  resolve([headset])
  await stale
  assert.equal(mic.snapshot().inputs[0].label, 'USB')
  adapter.enumerate = slow
  const stopped = mic.refreshDevices()
  mic.stop()
  resolve([headset])
  await stopped
  assert.deepEqual(mic.snapshot(), { status: 'off', selected: 0, inputs: [] })
})

test('webviews without enumeration still support the default input', async () => {
  const { mic, level } = fixture(async () => {
    throw new Error('not supported')
  })
  await mic.start()
  assert.equal(mic.status, 'active')
  assert.equal(level(), 1)
  assert.deepEqual(mic.snapshot().inputs, [])
  mic.stop()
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
