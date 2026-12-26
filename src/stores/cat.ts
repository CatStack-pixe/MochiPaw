// SPDX-FileCopyrightText: 2025 ayangweb
// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: MIT AND PolyForm-Noncommercial-1.0.0

import { defineStore } from 'pinia'
import { reactive, ref } from 'vue'

import type { MicrophoneSettings } from '@/utils/microphone'
import type { RenderQuality } from '@/utils/renderQuality'

import { normalizeMicrophoneSettings } from '@/utils/microphone'
import {
  MOUSE_LOOK_SMOOTHING_DEFAULT,
  MOUSE_LOOK_WINDOW_RELATIVE_DEFAULT,
  normalizeMouseLookSmoothing,
} from '@/utils/mouseLookSmoothing'
import { normalizeMouseMirrorY } from '@/utils/mouseMirrorSettings'
import { MOUSE_SENSITIVITY_DEFAULT, normalizeMouseSensitivity } from '@/utils/mouseSensitivity'
import { normalizeOverlayBackend } from '@/utils/overlay'
import { persistStateWhenWritable } from '@/utils/persistence'
import { normalizeRelativeMouseSensitivity, RELATIVE_MOUSE_SENSITIVITY_DEFAULT } from '@/utils/relativeMouse'
import { normalizeRenderQuality } from '@/utils/renderQuality'

export interface CatStore {
  microphone: MicrophoneSettings
  overlay: {
    enabled: boolean
    backend: 'desktop' | 'gamebar'
    targetFPS: 60 | 90 | 120
  }
  model: {
    mirror: boolean
    mouseMirror: boolean
    mouseMirrorY: boolean
    motionSound: boolean
    behavior: boolean
    typingExpression: boolean
    typingExpressionMinDelay: number
    typingExpressionMaxDelay: number
    typingBehaviorGroup: string
    autoReleaseDelay: number
    maxFPS: number
    renderQuality: RenderQuality
    ignoreMouse: boolean
    windowRelativeMouseLook: boolean
    mouseLookSmoothing: number
    legacyMouseLookSmoothing: number
    mouseSensitivity: number
    relativeMouseSensitivity: number
  }
  window: {
    visible: boolean
    passThrough: boolean
    alwaysOnTop: boolean
    gameMode: {
      enabled: boolean
      processes: string[]
    }
    scale: number
    opacity: number
    radius: number
    hideOnHover: boolean
    hideOnHoverDelay: number
  }
}

export type OverlayTargetFPS = CatStore['overlay']['targetFPS']

export function normalizeOverlayTargetFPS(value: unknown): OverlayTargetFPS {
  if (value === 90 || value === 120) return value
  return 60
}

export const useCatStore = defineStore('cat', () => {
  /* ------------ 废弃字段（后续删除） ------------ */

  /** @deprecated 请使用 `model.mirror` */
  const mirrorMode = ref(false)

  /** @deprecated 请使用 `model.mouseMirror` */
  const mouseMirror = ref(false)

  /** @deprecated 请使用 `window.passThrough` */
  const penetrable = ref(false)

  /** @deprecated 请使用 `window.alwaysOnTop` */
  const alwaysOnTop = ref(true)

  /** @deprecated 请使用 `window.scale` */
  const scale = ref(100)

  /** @deprecated 请使用 `window.opacity` */
  const opacity = ref(100)

  /** @deprecated 用于标识数据是否已迁移，后续版本将删除 */
  const migrated = ref(false)

  const model = reactive<CatStore['model']>({
    mirror: false,
    mouseMirror: false,
    mouseMirrorY: false,
    motionSound: true,
    behavior: true,
    typingExpression: true,
    typingExpressionMinDelay: 18,
    typingExpressionMaxDelay: 30,
    typingBehaviorGroup: 'default',
    autoReleaseDelay: 3,
    maxFPS: 60,
    renderQuality: 'balanced',
    ignoreMouse: false,
    windowRelativeMouseLook: MOUSE_LOOK_WINDOW_RELATIVE_DEFAULT,
    mouseLookSmoothing: MOUSE_LOOK_SMOOTHING_DEFAULT,
    legacyMouseLookSmoothing: MOUSE_LOOK_SMOOTHING_DEFAULT,
    mouseSensitivity: MOUSE_SENSITIVITY_DEFAULT,
    relativeMouseSensitivity: RELATIVE_MOUSE_SENSITIVITY_DEFAULT,
  })

  // Only tuning is persisted. Capture is a per-session action in the main window.
  const microphone = reactive(normalizeMicrophoneSettings())

  const overlay = reactive<CatStore['overlay']>({
    enabled: false,
    backend: 'desktop',
    targetFPS: 60,
  })

  const window = reactive<CatStore['window']>({
    visible: true,
    passThrough: false,
    alwaysOnTop: false,
    gameMode: {
      enabled: false,
      processes: ['VALORANT-Win64-Shipping.exe', 'VALORANT.exe'],
    },
    scale: 100,
    opacity: 100,
    radius: 0,
    hideOnHover: false,
    hideOnHoverDelay: 0,
  })

  const init = () => {
    Object.assign(microphone, normalizeMicrophoneSettings(microphone))
    model.renderQuality = normalizeRenderQuality(model.renderQuality)
    overlay.enabled = Boolean(overlay.enabled)
    overlay.backend = normalizeOverlayBackend(overlay.backend)
    overlay.targetFPS = normalizeOverlayTargetFPS(overlay.targetFPS)
    model.mouseMirrorY = normalizeMouseMirrorY(model.mouseMirrorY)

    if (typeof model.windowRelativeMouseLook !== 'boolean') {
      model.windowRelativeMouseLook = MOUSE_LOOK_WINDOW_RELATIVE_DEFAULT
    }

    model.mouseLookSmoothing = normalizeMouseLookSmoothing(model.mouseLookSmoothing)
    model.legacyMouseLookSmoothing = normalizeMouseLookSmoothing(model.legacyMouseLookSmoothing)
    model.mouseSensitivity = normalizeMouseSensitivity(model.mouseSensitivity)
    model.relativeMouseSensitivity = normalizeRelativeMouseSensitivity(model.relativeMouseSensitivity)

    if (!window.gameMode || !Array.isArray(window.gameMode.processes)) {
      window.gameMode = {
        enabled: false,
        processes: ['VALORANT-Win64-Shipping.exe', 'VALORANT.exe'],
      }
    }

    if (migrated.value) return

    model.mirror = mirrorMode.value
    model.mouseMirror = mouseMirror.value

    window.visible = true
    window.passThrough = penetrable.value
    window.alwaysOnTop = alwaysOnTop.value
    window.scale = scale.value
    window.opacity = opacity.value

    migrated.value = true
  }

  return {
    migrated,
    microphone,
    overlay,
    model,
    window,
    init,
  }
}, {
  tauri: {
    hooks: {
      beforeBackendSync: persistStateWhenWritable,
    },
  },
})
