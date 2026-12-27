// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import JSON5 from 'json5'
import { Application } from 'pixi.js'

import { CubismSetting, Live2DSprite, Priority } from '@/vendor/easy-live2d'

import './style.css'

type ModelId = 'standard' | 'keyboard' | 'gamepad'
type TargetFPS = 60 | 90 | 120

declare global {
  interface Window {
    chrome?: {
      webview?: {
        addEventListener: (type: 'message', listener: (event: MessageEvent<unknown>) => void) => void
        postMessage: (message: unknown) => void
      }
    }
  }
}

const root = document.querySelector<HTMLElement>('#app')!
const stage = document.querySelector<HTMLElement>('#stage')!
const background = document.querySelector<HTMLImageElement>('#background')!
const canvas = document.querySelector<HTMLCanvasElement>('#pet')!
const status = document.querySelector<HTMLOutputElement>('#status')!
const motionButton = document.querySelector<HTMLButtonElement>('#motion')!
const expressionButton = document.querySelector<HTMLButtonElement>('#expression')!
const app = new Application()
const contextEvents = new AbortController()

let sprite: Live2DSprite | undefined
let modelReady = false
let contextLost = false
// Unscaled model size, measured when the model becomes ready, as the desktop pet does.
let modelSize: { width: number, height: number } | undefined
let loadGeneration = 0
let modelId: ModelId = 'standard'
let targetFPS: TargetFPS = 60
let overlayVisible = false
let motionIndex = 0
let expressionIndex = 0
let resizeObserver: ResizeObserver | undefined
let sampledFrames = 0
let sampleStartedAt = 0
let heartbeatFrames = 0
let heartbeatStartedAt = 0

interface WidgetHostMessage {
  type?: string
  targetFPS?: number
  modelId?: string
  visible?: boolean
  controlsVisible?: boolean
}

function handleWidgetHostMessage(message: WidgetHostMessage) {
  if (contextLost) return
  if (message.type === 'set-overlay-fps' && [60, 90, 120].includes(message.targetFPS ?? -1)) {
    targetFPS = message.targetFPS as TargetFPS
    app.ticker.maxFPS = targetFPS
    setStatus(`${modelId} · 0 / ${targetFPS} FPS`)
  } else if (
    message.type === 'set-model'
    && ['standard', 'keyboard', 'gamepad'].includes(message.modelId ?? '')
    && message.modelId !== modelId
  ) {
    modelId = message.modelId as ModelId
    void loadModel(modelId)
  } else if (message.type === 'set-visible') {
    overlayVisible = Boolean(message.visible)
    sampledFrames = 0
    heartbeatFrames = 0
    sampleStartedAt = performance.now()
    heartbeatStartedAt = sampleStartedAt
    if (overlayVisible) app.start()
    else app.stop()
  } else if (message.type === 'set-controls-visible') {
    const controls = document.querySelector<HTMLElement>('.controls')
    if (controls) controls.hidden = message.controlsVisible === false
  }
}

function setStatus(message: string) {
  status.value = message
}

function getModelBaseUrl(modelId: ModelId) {
  return new URL(`../../gamebar-assets/models/${modelId}/`, document.location.href)
}

function fitModel() {
  const model = sprite
  const availableWidth = root.clientWidth
  const availableHeight = root.clientHeight
  if (!model || !modelSize || availableWidth <= 0 || availableHeight <= 0) return

  // Fit the model's own frame inside the widget and size the stage to it, so the
  // background image and the Live2D canvas share one box like the desktop pet.
  const scale = Math.min(availableWidth / modelSize.width, availableHeight / modelSize.height)
  const width = Math.max(1, Math.round(modelSize.width * scale))
  const height = Math.max(1, Math.round(modelSize.height * scale))
  stage.style.width = `${width}px`
  stage.style.height = `${height}px`

  app.renderer.resize(width, height)
  model.scale.set(scale)
  model.anchor.set(0.5)
  model.x = width / 2
  model.y = height / 2
}

function showBackground(modelBaseUrl: URL | undefined) {
  background.hidden = true
  background.onload = null
  background.onerror = null
  if (!modelBaseUrl) {
    background.removeAttribute('src')
    return
  }
  // Custom models may not have a background; the pet is still shown on its own.
  background.onload = () => {
    background.hidden = false
  }
  background.onerror = () => {
    background.hidden = true
  }
  background.src = new URL('resources/background.png', modelBaseUrl).href
}

async function loadModel(modelId: ModelId) {
  const generation = ++loadGeneration
  const previous = sprite
  sprite = undefined
  modelReady = false
  modelSize = undefined
  sendToWidgetHost({ type: 'model-loading', modelId })
  showBackground(undefined)
  if (previous) {
    app.stage.removeChild(previous)
    previous.destroy()
  }
  setStatus(`Loading ${modelId} model…`)

  const modelBaseUrl = getModelBaseUrl(modelId)
  const modelJsonUrl = new URL('cat.model3.json', modelBaseUrl)
  try {
    const response = await fetch(modelJsonUrl)
    if (!response.ok) throw new Error(`Model file request failed (${response.status})`)
    const modelJSON = JSON5.parse(await response.text()) as object
    if (generation !== loadGeneration) return

    const setting = new CubismSetting({ modelJSON })
    setting.redirectPath(({ file }) => new URL(file, modelBaseUrl).href)
    const nextSprite = new Live2DSprite({ modelSetting: setting, ticker: app.ticker })
    sprite = nextSprite
    app.stage.addChild(nextSprite)
    app.start()
    await nextSprite.ready
    if (generation !== loadGeneration || sprite !== nextSprite) {
      app.stage.removeChild(nextSprite)
      nextSprite.destroy()
      return
    }

    motionIndex = 0
    expressionIndex = 0
    const canvasSize = nextSprite.getModelCanvasSize()
    modelSize = {
      width: nextSprite.width || canvasSize?.width || 1,
      height: nextSprite.height || canvasSize?.height || 1,
    }
    showBackground(modelBaseUrl)
    fitModel()
    modelReady = true
    sendToWidgetHost({ type: 'model-ready', modelId })
    if (overlayVisible) app.start()
    else app.stop()
    setStatus(`${modelId} · 0 / ${targetFPS} FPS`)
  } catch (error) {
    if (generation !== loadGeneration) return
    modelReady = false
    app.stop()
    showBackground(undefined)
    sendToWidgetHost({ type: 'model-failed', modelId })
    setStatus(`Live2D load failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function initialize() {
  await app.init({
    canvas,
    backgroundAlpha: 0,
    autoDensity: true,
    resolution: window.devicePixelRatio || 1,
    antialias: true,
    autoStart: false,
  })
  app.ticker.maxFPS = targetFPS
  sampleStartedAt = performance.now()
  heartbeatStartedAt = sampleStartedAt
  app.ticker.add(() => {
    sampledFrames += 1
    const now = performance.now()
    if (overlayVisible && modelReady && sprite) {
      heartbeatFrames += 1
      const heartbeatElapsed = now - heartbeatStartedAt
      if (heartbeatElapsed >= 500) {
        sendToWidgetHost({
          type: 'render-heartbeat',
          modelId,
          frames: heartbeatFrames,
        })
        heartbeatFrames = 0
        heartbeatStartedAt = now
      }
    } else {
      heartbeatFrames = 0
      heartbeatStartedAt = now
    }
    const elapsed = now - sampleStartedAt
    if (elapsed < 1000) return

    const actualFPS = Math.round(sampledFrames * 1000 / elapsed)
    sampledFrames = 0
    sampleStartedAt = now
    if (sprite) setStatus(`${modelId} · ${actualFPS} / ${targetFPS} FPS`)
    sendToWidgetHost({ type: 'fps-stat', actualFPS, targetFPS })
  })
  resizeObserver = new ResizeObserver(fitModel)
  // The canvas now takes its size from the stage, so watch the widget area instead.
  resizeObserver.observe(root)

  motionButton.addEventListener('click', () => {
    const current = sprite
    if (!current) return
    const motions = current.getMotions()
    if (!motions.length) return
    const motion = motions[motionIndex++ % motions.length]
    void current.startMotion({
      group: motion.group,
      no: motion.no,
      priority: Priority.Normal,
    })
  })
  expressionButton.addEventListener('click', () => {
    const current = sprite
    if (!current) return
    const expressions = current.getExpressions()
    if (!expressions.length) return
    current.setExpression({ index: expressionIndex++ % expressions.length })
  })

  window.chrome?.webview?.addEventListener('message', (event: MessageEvent<unknown>) => {
    handleWidgetHostMessage(event.data as WidgetHostMessage)
  })
  window.addEventListener('message', (event: MessageEvent<WidgetHostMessage>) => {
    handleWidgetHostMessage(event.data)
  })
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault()
    contextLost = true
    loadGeneration += 1
    modelReady = false
    app.stop()
    sendToWidgetHost({ type: 'render-failed', modelId })
  }, { signal: contextEvents.signal })

  // Recreate Pixi and Cubism together so no stale GPU handles survive.
  // The host replays visibility, model and FPS on the next widget-ready.
  canvas.addEventListener('webglcontextrestored', () => {
    if (contextLost) window.location.reload()
  }, { once: true, signal: contextEvents.signal })

  await loadModel(modelId)
  if (contextLost) return
  app.stop()
  sendToWidgetHost({ type: 'widget-ready', targetFPS })
}

function sendToWidgetHost(message: Record<string, unknown>) {
  if (window.chrome?.webview) {
    window.chrome.webview.postMessage(message)
    return
  }

  const external = (window as Window & { external?: { notify?: (value: string) => void } }).external
  external?.notify?.(JSON.stringify(message))
}

window.addEventListener('beforeunload', () => {
  // Pixi can emit context loss while destroying its already stopped ticker.
  contextEvents.abort()
  loadGeneration += 1
  modelReady = false
  sendToWidgetHost({ type: 'model-unloaded', modelId })
  resizeObserver?.disconnect()
  if (sprite) {
    app.stage.removeChild(sprite)
    sprite.destroy()
  }
  app.destroy({ removeView: false }, { children: true })
})

void initialize().catch((error: unknown) => {
  modelReady = false
  sendToWidgetHost({ type: 'render-failed', modelId })
  setStatus(`Overlay initialization failed: ${error instanceof Error ? error.message : String(error)}`)
})
