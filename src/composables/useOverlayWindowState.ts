// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import { onMounted, shallowRef } from 'vue'

import type { OverlayWindowState } from '@/plugins/window'

import { useTauriListen } from '@/composables/useTauriListen'
import { LISTEN_KEY } from '@/constants'
import { getOverlayWindowState } from '@/plugins/window'
import { isWindows } from '@/utils/platform'

export function useOverlayWindowState() {
  const state = shallowRef<OverlayWindowState>()
  if (!isWindows) return state

  const { ready } = useTauriListen<OverlayWindowState>(LISTEN_KEY.OVERLAY_STATE_CHANGED, ({ payload }) => {
    state.value = payload
  })

  onMounted(async () => {
    // Subscribe first. A newer notification takes precedence over the initial snapshot.
    await ready
    if (state.value) return
    const snapshot = await getOverlayWindowState()
    state.value ??= snapshot
  })

  return state
}
