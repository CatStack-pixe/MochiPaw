// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import type { OverlayTargetFPS } from '@/stores/cat'

export interface OverlaySessionOptions {
  enabled: boolean
  visible: boolean
  modelId?: string
  targetFPS: OverlayTargetFPS
  passThrough: boolean
}

export function overlaySessionArgs({ enabled, visible, modelId, targetFPS, passThrough }: OverlaySessionOptions) {
  return { config: { enabled, visible, modelId, targetFps: targetFPS, passThrough } }
}

export function widgetModelId(model?: { isPreset: boolean, mode: string }) {
  return model?.isPreset ? model.mode : undefined
}

export function clampOverlayRefreshRate(refreshRate: number | undefined) {
  if (!Number.isFinite(refreshRate) || !refreshRate || refreshRate <= 0) return 60

  return Math.min(240, Math.round(refreshRate))
}

export function resolveOverlayFPS(targetFPS: OverlayTargetFPS, refreshRate?: number) {
  return Math.min(targetFPS, clampOverlayRefreshRate(refreshRate))
}

export function isOverlayFrameDue(
  previousFrameAt: number | undefined,
  now: number,
  targetFPS: OverlayTargetFPS,
) {
  if (previousFrameAt === undefined) return true

  return now - previousFrameAt >= 1000 / targetFPS
}
