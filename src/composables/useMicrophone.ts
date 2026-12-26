// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import type { Ref } from 'vue'

import { emitTo } from '@tauri-apps/api/event'
import { useEventListener } from '@vueuse/core'
import { onUnmounted, ref, watch } from 'vue'

import type { MicrophoneCommand, MicrophoneStatus } from '@/utils/microphone'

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
  const send = (status: MicrophoneStatus) => {
    // Preferences may have been closed while the permission prompt was open.
    void emitTo(WINDOW_LABEL.PREFERENCE, STATUS, status).catch(() => {})
  }
  const mic = createMicrophone({
    request: () => navigator.mediaDevices.getUserMedia({ audio: true, video: false }),
    createContext: () => new AudioContext(),
    settings: cat.microphone,
    setSource: sample => live2d.setLipSyncInput(sample),
    onStatus: send,
  })

  useTauriListen<MicrophoneCommand>(REQUEST, ({ payload }) => {
    if (payload === 'query') send(mic.status)
    if (payload === 'stop') mic.stop()
    if (payload !== 'start') return
    if (!visible.value) return mic.stop('hidden')
    if (!live2d.getParameterValueRange('ParamMouthOpenY') && !live2d.getParameterValueRange('ParamMouthForm')) return mic.stop('noModel')
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === 'undefined') return mic.stop('unsupported')
    void mic.start()
  })

  const release = () => {
    if (mic.status === 'active' || mic.status === 'requesting') mic.stop()
  }
  watch([visible, model], release, { flush: 'sync' })
  useEventListener(window, 'pagehide', release)
  onUnmounted(release)
}

export function useMicrophoneControl() {
  const status = ref<MicrophoneStatus>('off')
  const { ready } = useTauriListen<MicrophoneStatus>(STATUS, ({ payload }) => {
    status.value = payload
  })
  async function request(command: MicrophoneCommand) {
    try {
      await ready
      await emitTo(WINDOW_LABEL.MAIN, REQUEST, command)
    } catch {
      // A failed stop request is not proof that capture ended. Keep the
      // switch enabled so the user can retry or hide the main pet.
      if (command !== 'stop') status.value = 'unavailable'
    }
  }
  void request('query')

  return { status, request }
}
