// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

export type MicrophoneStatus = 'off' | 'requesting' | 'active' | 'denied' | 'unavailable' | 'unsupported' | 'noModel' | 'hidden'
export type MicrophoneCommand = 'start' | 'stop' | 'query'

export const microphoneControls = {
  sensitivity: { min: 1, max: 30, initial: 10 },
  threshold: { min: 0, max: 20, initial: 1 },
  smoothing: { min: 0, max: 300, initial: 75 },
}

export type MicrophoneSettings = Record<keyof typeof microphoneControls, number>

export function normalizeMicrophoneSettings(value?: Partial<MicrophoneSettings> | null): MicrophoneSettings {
  function read(key: keyof MicrophoneSettings) {
    const { min, max, initial } = microphoneControls[key]
    const current = value?.[key]
    return typeof current === 'number' && Number.isFinite(current) ? Math.max(min, Math.min(current, max)) : initial
  }
  return { sensitivity: read('sensitivity'), threshold: read('threshold'), smoothing: read('smoothing') }
}

// RMS noise gate and a frame-rate independent low-pass filter. Only the
// normalized level reaches the renderer. No samples enter the store or IPC.
export function mouthLevel(samples: Float32Array, settings: MicrophoneSettings, previous: number, elapsedMs: number) {
  let sum = 0
  for (const sample of samples) sum += sample * sample
  const rms = Math.sqrt(sum / samples.length)
  const target = Math.min(1, Math.max(0, rms - settings.threshold / 100) * settings.sensitivity)
  const alpha = settings.smoothing ? 1 - Math.exp(-elapsedMs / settings.smoothing) : 1
  return previous + (target - previous) * alpha
}

interface MicrophoneAdapter {
  request: () => Promise<MediaStream>
  createContext: () => AudioContext
  settings: MicrophoneSettings
  setSource: (source?: () => number) => void
  onStatus: (status: MicrophoneStatus) => void
}

export function createMicrophone(adapter: MicrophoneAdapter) {
  let status: MicrophoneStatus = 'off'
  let generation = 0
  let stream: MediaStream | undefined
  let context: AudioContext | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined

  function notify(next: MicrophoneStatus) {
    status = next
    adapter.onStatus(next)
  }

  function stop(next: MicrophoneStatus = 'off') {
    generation++
    clearTimeout(timeout)
    adapter.setSource()
    stream?.getTracks().forEach(track => track.stop())
    stream = undefined
    void context?.close().catch(() => {})
    context = undefined
    notify(next)
  }

  async function start() {
    if (status === 'requesting' || status === 'active') return
    const id = ++generation
    notify('requesting')
    try {
      const acquired = await adapter.request()
      // A permission prompt may resolve long after the user turned it off.
      if (id !== generation) {
        acquired.getTracks().forEach(track => track.stop())
        return
      }
      stream = acquired
      const track = stream.getAudioTracks()[0]
      if (!track || track.readyState !== 'live') return stop('unavailable')
      const failed = () => {
        if (id === generation) stop('unavailable')
      }
      track.addEventListener('ended', failed, { once: true })
      const audio = adapter.createContext()
      context = audio
      const analyser = audio.createAnalyser()
      if (typeof analyser.getFloatTimeDomainData !== 'function') return stop('unsupported')
      analyser.fftSize = 1024
      audio.createMediaStreamSource(stream).connect(analyser)
      // Never connect the microphone to the speaker output.
      timeout = setTimeout(failed, 5000)
      if (audio.state !== 'running') await audio.resume()
      if (id !== generation) return
      clearTimeout(timeout)
      if (audio.state !== 'running') return stop('unavailable')
      audio.onstatechange = () => {
        if (audio.state !== 'running') failed()
      }

      const samples = new Float32Array(analyser.fftSize)
      let previous = 0
      let last = performance.now()
      adapter.setSource(() => {
        try {
          analyser.getFloatTimeDomainData(samples)
        } catch {
          // Device failure must not interrupt the pet's render loop.
          failed()
          return 0
        }
        const now = performance.now()
        previous = mouthLevel(samples, adapter.settings, previous, now - last)
        last = now
        return previous
      })
      notify('active')
    } catch (error) {
      if (id !== generation) return
      const name = error instanceof Error ? error.name : ''
      stop(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable')
    }
  }

  return {
    start,
    stop,
    get status() {
      return status
    },
  }
}
