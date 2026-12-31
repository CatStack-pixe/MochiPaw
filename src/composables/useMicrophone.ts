// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import type { Ref } from 'vue'

import { emitTo } from '@tauri-apps/api/event'
import { useEventListener } from '@vueuse/core'
import { onUnmounted, ref, watch } from 'vue'

import type { MicrophoneCommand, MicrophoneState, MicrophoneStatus } from '@/utils/microphone'

import { WINDOW_LABEL } from '@/constants'
import { useCatStore } from '@/stores/cat'
import { createMicrophone } from '@/utils/microphone'

import { useTauriListen } from './useTauriListen'

const REQUEST = 'microphone-request'
const STATUS = 'microphone-status'

export function useMicrophone(
  live2d: typeof import('@/utils/live2d').default,
  visible: Readonly<Ref<boolean>>,
  model: Readonly<Ref<string | undefined>>,
) {
  const cat = useCatStore()
  const send = (state: MicrophoneState) => {
    // Preferences may have been closed while the permission prompt was open.
    void emitTo(WINDOW_LABEL.PREFERENCE, STATUS, state).catch(() => {})
  }
  const mic = createMicrophone({
    request: constraints => navigator.mediaDevices.getUserMedia(constraints),
    enumerate: () => navigator.mediaDevices.enumerateDevices(),
    createContext: () => new AudioContext(),
    settings: cat.microphone,
    setSource: sample => live2d.setLipSyncInput(sample),
    onStatus: send,
  })

  useTauriListen<MicrophoneCommand>(REQUEST, ({ payload }) => {
    if (payload === 'query') return send(mic.snapshot())
    if (payload === 'stop') return mic.stop()
    if (payload !== 'start' && (!payload || typeof payload !== 'object' || !Number.isInteger(payload.select))) return
    if (!visible.value) return mic.stop('hidden')
    if (!live2d.overlayInput && !live2d.getParameterValueRange('ParamMouthOpenY') && !live2d.getParameterValueRange('ParamMouthForm')) return mic.stop('noModel')
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === 'undefined') return mic.stop('unsupported')
    void mic.start(payload === 'start' ? undefined : payload.select)
  })

  const release = () => {
    if (mic.status === 'active' || mic.status === 'requesting' || mic.status === 'disconnected') mic.stop()
  }
  watch([visible, model], release, { flush: 'sync' })
  if (navigator.mediaDevices) useEventListener(navigator.mediaDevices, 'devicechange', mic.refreshDevices)
  useEventListener(window, 'pagehide', release)
  onUnmounted(release)
}

export function useMicrophoneControl() {
  const status = ref<MicrophoneStatus>('off')
  const inputs = ref<MicrophoneState['inputs']>([])
  const selected = ref(0)
  const { ready } = useTauriListen<MicrophoneState>(STATUS, ({ payload }) => {
    status.value = payload.status
    inputs.value = payload.inputs
    selected.value = payload.selected
  })
  async function request(command: MicrophoneCommand) {
    try {
      await ready
      await emitTo(WINDOW_LABEL.MAIN, REQUEST, command)
    } catch {
      // A failed stop request is not proof that capture ended. Keep the
      // switch enabled so the user can retry or hide the main pet.
      if (status.value !== 'active' && status.value !== 'requesting') status.value = 'unavailable'
    }
  }
  void request('query')

  function select(value: unknown) {
    if (typeof value === 'number') void request({ select: value })
  }

  return { status, request, inputs, selected, select }
}
