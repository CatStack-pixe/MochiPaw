// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import type { OverlayInputFrame } from '@/utils/overlayInput'
import type { Live2DSprite } from '@/vendor/easy-live2d'

import { getMouseLookParameterValue } from '@/utils/mouseLook'
import { getMouseLookInterpolationAlpha } from '@/utils/mouseLookSmoothing'
import { Config, Priority } from '@/vendor/easy-live2d'

const lookParameters = [
  'ParamMouseX',
  'ParamMouseY',
  'ParamAngleX',
  'ParamAngleY',
  'ParamAngleZ',
  'ParamEyeBallX',
  'ParamEyeBallY',
]

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

// Use the desktop renderer's physics gain for the Cubism drag controller.
function dragTarget(ratio: number) {
  return clamp((1 - 2 * ratio) * 1.4, -1, 1)
}

export function validInputFrame(frame?: OverlayInputFrame) {
  if (!frame?.modelId || !frame.appearance || !frame.params || !Array.isArray(frame.layers)) return false
  // Reject the whole snapshot so a malformed release cannot leave a parameter pressed.
  if (typeof frame.params !== 'object' || Array.isArray(frame.params) || !Object.values(frame.params).every(Number.isFinite)) return false
  const { opacity, radius, hideOnHoverDelay, smoothing } = frame.appearance
  return [opacity, radius, hideOnHoverDelay, smoothing].every(Number.isFinite)
    && frame.layers.length <= 24 && frame.layers.every(path => typeof path === 'string')
    && (frame.look == null || (Array.isArray(frame.look) && frame.look.length === 2 && frame.look.every(Number.isFinite)))
    && (frame.mouth == null || Number.isFinite(frame.mouth))
}

export function createDesktopInput(stage: HTMLElement, sprite: Live2DSprite, base: URL) {
  const layers = new Map<string, HTMLImageElement>()
  const position = { x: 0.5, y: 0.5 }
  let previous: OverlayInputFrame | undefined
  let lastMotion: number | undefined

  function updateLayers(paths: string[]) {
    for (const [path, image] of layers) {
      if (paths.includes(path)) continue
      image.remove()
      layers.delete(path)
    }

    for (const path of paths) {
      if (layers.has(path) || !/^(?:left-keys|right-keys|keyboards|faces)\/[\w-]+\.png$/.test(path)) continue
      const image = new Image()
      image.alt = ''
      image.className = 'pressed-key'
      image.src = new URL(`resources/${path}`, base).href
      layers.set(path, image)
      stage.append(image)
    }
  }

  function update(frame?: OverlayInputFrame) {
    const appearance = frame?.appearance
    const last = previous?.appearance
    if (frame?.hovered !== previous?.hovered) stage.classList.toggle('desktop-hover', frame?.hovered === true)
    if (appearance?.opacity !== last?.opacity) stage.style.opacity = String(clamp(appearance?.opacity ?? 100, 0, 100) / 100)
    if (appearance?.radius !== last?.radius) stage.style.borderRadius = `${clamp(appearance?.radius ?? 0, 0, 100)}%`
    if (appearance?.mirror !== last?.mirror) stage.classList.toggle('mirrored', Boolean(appearance?.mirror))
    if (appearance?.hideOnHover !== last?.hideOnHover) stage.classList.toggle('hide-on-hover', Boolean(appearance?.hideOnHover))
    if (appearance?.hideOnHoverDelay !== last?.hideOnHoverDelay) {
      stage.style.setProperty('--hover-delay', `${Math.max(0, appearance?.hideOnHoverDelay ?? 0)}s`)
    }
    Config.MotionSound = appearance?.motionSound ?? false
    updateLayers(frame?.layers ?? [])

    for (const id of Object.keys(previous?.params ?? {})) {
      if (/^(?:CatParam|ParamMouse)/.test(id) && frame?.params?.[id] === undefined) sprite.setParameterValueById(id, 0)
    }
    for (const [id, value] of Object.entries(frame?.params ?? {})) {
      if (!/^(?:CatParam|ParamMouse)/.test(id) || !Number.isFinite(value) || previous?.params?.[id] === value) continue
      const range = sprite.getParameterValueRangeById(id)
      if (!range) continue
      const normalized = /^CatParamStick[LR][XY]$/.test(id) ? value * range.max : value
      sprite.setParameterValueById(id, clamp(normalized, range.min, range.max))
    }

    if ((frame?.mouth !== undefined) !== (previous?.mouth !== undefined)) {
      sprite.setLipSyncInput(frame?.mouth !== undefined ? () => previous?.mouth ?? 0 : undefined)
    }

    if (frame?.expression !== previous?.expression) {
      if (frame?.expression != null && Number.isInteger(frame.expression) && sprite.getExpressions()[frame.expression]) {
        sprite.setExpression({ index: frame.expression })
      } else {
        // Match the desktop clear path until easy-live2d exposes this operation.
        const model = sprite as unknown as {
          _model?: { expressionCtrl?: { _expressionManager?: { stopAllMotions: () => void } } }
        }
        model._model?.expressionCtrl?._expressionManager?.stopAllMotions()
      }
    }

    const motion = frame?.motion
    if (motion && motion.seq !== lastMotion) {
      lastMotion = motion.seq
      if (sprite.getMotions().some(item => item.group === motion.group && item.no === motion.index)) {
        void sprite.startMotion({ group: motion.group, no: motion.index, priority: Priority.Normal })
      }
    }
    if (!frame) lastMotion = undefined
    if (previous?.look && !frame?.look) setLook(0.5, 0.5)
    previous = frame
  }

  function setLook(x: number, y: number) {
    position.x = x
    position.y = y
    for (const id of lookParameters) {
      const range = sprite.getParameterValueRangeById(id)
      if (!range) continue
      const axis = id.endsWith('X') ? 'X' : id.endsWith('Y') ? 'Y' : 'Z'
      sprite.setParameterValueById(id, getMouseLookParameterValue(axis, range, position))
    }
    sprite.setDragging(dragTarget(x), dragTarget(y))
  }

  function tick(deltaMS: number) {
    if (!previous?.look) return
    const [x, y] = previous.look
    if (position.x === x && position.y === y) return
    const alpha = getMouseLookInterpolationAlpha(previous.appearance.smoothing, deltaMS)
    const dx = x - position.x
    const dy = y - position.y
    if (Math.abs(dx) + Math.abs(dy) < 0.0001) setLook(x, y)
    else setLook(position.x + dx * alpha, position.y + dy * alpha)
  }

  return { update, tick }
}
