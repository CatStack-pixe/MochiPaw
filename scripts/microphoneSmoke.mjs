// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import assert from 'node:assert/strict'

// rendererSmoke launches an isolated Chromium process with synthetic devices.
// Exercise browser permissions, Web Audio and track cleanup without real input.
export async function checkMicrophone(browser, base) {
  for (const granted of [true, false]) {
    const context = await browser.newContext()
    try {
      await context.grantPermissions(granted ? ['microphone'] : [], { origin: new URL(base).origin })
      const page = await context.newPage()
      await page.goto(new URL('microphone-smoke', base).href)
      const result = await page.evaluate(async () => {
        const { createMicrophone, normalizeMicrophoneSettings } = await import('/src/utils/microphone.ts')
        const tracks = []
        const contexts = []
        let sample
        let peak = 0
        let unsupported = false
        let enumeration
        const mic = createMicrophone({
          settings: normalizeMicrophoneSettings(),
          async request(constraints) {
            const stream = await navigator.mediaDevices.getUserMedia(constraints).catch((error) => {
              unsupported = error.name === 'NotSupportedError'
              throw error
            })
            tracks.push(...stream.getAudioTracks())
            return stream
          },
          enumerate() {
            enumeration = navigator.mediaDevices.enumerateDevices()
            return enumeration
          },
          createContext() {
            const audio = new AudioContext()
            contexts.push(audio)
            return audio
          },
          setSource(source) {
            sample = source
          },
          onStatus() {},
        })

        await mic.start()
        await enumeration
        const first = mic.snapshot().inputs[0]
        if (first) await mic.start(first.value)
        const deadline = performance.now() + 4000
        while (!peak && performance.now() < deadline) {
          if (!sample) break
          await new Promise(resolve => setTimeout(resolve, 25))
          peak = sample?.() ?? 0
        }
        const status = mic.status
        const switched = Boolean(first && mic.snapshot().selected === first.value
          && tracks[0].readyState === 'ended' && tracks[1]?.readyState === 'live')
        mic.stop()
        return {
          status,
          unsupported,
          switched,
          signal: peak > 0 && peak <= 1,
          streams: tracks.length,
          released: !sample && mic.status === 'off' && tracks.every(track => track.readyState === 'ended')
            && contexts.every(audio => audio.state === 'closed'),
        }
      })
      // Some headless Edge builds expose the API but reject all media.
      // Only accept this fallback when the engine itself reported that error.
      if (result.unsupported) {
        assert.deepEqual(result, { status: 'unsupported', unsupported: true, switched: false, signal: false, streams: 0, released: true })
        console.warn('Virtual microphone unavailable in this browser. Verified unsupported state only.')
        continue
      }
      assert.deepEqual(result, {
        status: granted ? 'active' : 'denied',
        unsupported: false,
        switched: granted,
        signal: granted,
        streams: granted ? 2 : 0,
        released: true,
      })
      console.log('Virtual microphone', result)
    } finally {
      await context.close()
    }
  }
}
