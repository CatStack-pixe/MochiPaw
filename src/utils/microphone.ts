// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

export type MicrophoneStatus = 'off' | 'requesting' | 'active' | 'denied' | 'unavailable' | 'disconnected' | 'unsupported' | 'noModel' | 'hidden'
export type MicrophoneCommand = 'start' | 'stop' | 'query' | { select: number }

export interface MicrophoneState {
  status: MicrophoneStatus
  selected: number
  inputs: { value: number, label: string }[]
}

type AudioInput = Pick<MediaDeviceInfo, 'kind' | 'deviceId' | 'label'>
const systemDefault = { value: 0, deviceId: '' }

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
  request: (constraints: MediaStreamConstraints) => Promise<MediaStream>
  enumerate?: () => Promise<AudioInput[]>
  createContext: () => AudioContext
  settings: MicrophoneSettings
  setSource: (source?: () => number) => void
  onStatus: (state: MicrophoneState) => void
}

export function createMicrophone(adapter: MicrophoneAdapter) {
  let status: MicrophoneStatus = 'off'
  let generation = 0
  let stream: MediaStream | undefined
  let context: AudioContext | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined

  // Keep device identifiers in this webview. A stale selection must never
  // address a different microphone after a device change or across sessions.
  let selected = systemDefault
  let inputs: (typeof systemDefault & { label: string })[] = []
  let nextValue = 1
  let enumeration = 0

  function snapshot(): MicrophoneState {
    return {
      status,
      selected: selected.value,
      inputs: inputs.map(({ value, label }) => ({ value, label })),
    }
  }

  function notify(next: MicrophoneStatus) {
    status = next
    adapter.onStatus(snapshot())
  }

  async function refreshDevices() {
    if (status !== 'active' || !adapter.enumerate) return
    const version = ++enumeration
    let devices: AudioInput[]
    try {
      devices = await adapter.enumerate()
    } catch {
      // Device lists are optional. Keep the working stream available.
      return
    }
    if (version !== enumeration) return
    const available = new Map<string, string>()
    for (const { kind, deviceId, label } of devices) {
      if (kind === 'audioinput' && deviceId && deviceId !== 'default') available.set(deviceId, label)
    }
    if (selected.deviceId && !available.has(selected.deviceId)) return stop('disconnected')

    inputs = Array.from(available, ([deviceId, label]) => ({
      deviceId,
      label,
      value: selected.deviceId === deviceId ? selected.value : inputs.find(input => input.deviceId === deviceId)?.value ?? nextValue++,
    }))
    notify('active')
  }

  function release() {
    generation++
    enumeration++
    clearTimeout(timeout)
    adapter.setSource()
    stream?.getTracks().forEach(track => track.stop())
    stream = undefined
    void context?.close().catch(() => {})
    context = undefined
  }

  function stop(next: MicrophoneStatus = 'off') {
    release()
    inputs = []
    if (next !== 'disconnected') selected = systemDefault
    notify(next)
  }

  async function start(value?: number) {
    if (status === 'requesting') return
    if (value !== undefined) {
      if (status !== 'active' && status !== 'disconnected') return
      const next = value === 0 ? systemDefault : inputs.find(input => input.value === value)
      if (!next || (status === 'active' && value === selected.value)) return
      selected = next
      release()
    } else if (status === 'active') {
      return
    }
    const id = ++generation
    notify('requesting')
    try {
      const acquired = await adapter.request({
        audio: selected.deviceId ? { deviceId: { exact: selected.deviceId } } : true,
        video: false,
      })
      // A permission prompt may resolve long after the user turned it off.
      if (id !== generation) {
        acquired.getTracks().forEach(track => track.stop())
        return
      }
      stream = acquired
      const track = stream.getAudioTracks()[0]
      if (!track || track.readyState !== 'live') return stop('unavailable')
      // Some embedded runtimes can ignore a device constraint. Refuse a
      // different input if the track exposes the actual device identifier.
      const actualId = track.getSettings?.().deviceId
      if (selected.deviceId && actualId && actualId !== selected.deviceId) return stop('disconnected')
      const failed = () => {
        if (id === generation) stop('unavailable')
      }
      track.addEventListener('ended', () => {
        if (id === generation) stop('disconnected')
      }, { once: true })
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
      void refreshDevices()
    } catch (error) {
      if (id !== generation) return
      const name = error instanceof Error ? error.name : ''
      if (name === 'NotSupportedError') return stop('unsupported')
      if (selected.deviceId && (name === 'OverconstrainedError' || name === 'NotFoundError')) return stop('disconnected')
      stop(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable')
    }
  }

  return {
    start,
    stop,
    refreshDevices,
    snapshot,
    get status() {
      return status
    },
  }
}
