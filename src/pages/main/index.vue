<!-- SPDX-FileCopyrightText: 2025 ayangweb
  SPDX-FileCopyrightText: 2026 InfinityXCat
  SPDX-License-Identifier: MIT AND PolyForm-Noncommercial-1.0.0
 -->

<script setup lang="ts">
import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { PhysicalSize } from '@tauri-apps/api/dpi'
import { emit, emitTo } from '@tauri-apps/api/event'
import { Menu } from '@tauri-apps/api/menu'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { exists, readDir } from '@tauri-apps/plugin-fs'
import { useDebounceFn, useDevicePixelRatio, useDocumentVisibility, useEventListener } from '@vueuse/core'
import { round } from 'es-toolkit'
import { computed, nextTick, onMounted, onUnmounted, ref, toRaw, watch } from 'vue'
import { useRoute } from 'vue-router'

import type { Model, ModelMotionInfo, ModelSwitchAcknowledgement, ModelSwitchRequest, SubModelInstance } from '@/stores/model'
import type { CursorBounds } from '@/utils/relativeMouse'
import type { DeviceInputEvent, SubModelInputFrame } from '@/utils/subModelRuntime'
import type { TypingStatsState } from '@/utils/typingStatsPersistence'
import type { TypingStatsOperationAcknowledgement, TypingStatsOperationRequest } from '@/utils/typingStatsRequest'

import { useAppMenu } from '@/composables/useAppMenu'
import { useDevice } from '@/composables/useDevice'
import { useGamepad } from '@/composables/useGamepad'
import { useMicrophone } from '@/composables/useMicrophone'
import { useModel } from '@/composables/useModel'
import { useOverlayWindowState } from '@/composables/useOverlayWindowState'
import { useTauriListen } from '@/composables/useTauriListen'
import { LISTEN_KEY, WINDOW_LABEL } from '@/constants'
import {
  hideWindow,
  setAlwaysOnTop,
  setOverlaySession,
  setPassThrough,
  setTaskbarVisibility,
  showWindow,
} from '@/plugins/window'
import { useCatStore } from '@/stores/cat'
import { useGeneralStore } from '@/stores/general.ts'
import { useModelStore } from '@/stores/model'
import { usePomodoroStore } from '@/stores/pomodoro'
import {
  isCountableTypingEvent,
  useTypingStatsStore,
  waitForTypingStatsPersistenceHydration,
} from '@/stores/typingStats'
import { logDebug, logError, logInfo, logStep, logTrace, logWarn } from '@/utils/diagnostics'
import { isImage } from '@/utils/is'
import live2d from '@/utils/live2d'
import { requestModelStoreSave } from '@/utils/modelPersistence'
import { executeModelSwitchTransaction } from '@/utils/modelSwitch'
import { getActiveMouseLookSmoothing } from '@/utils/mouseLookSmoothing'
import { widgetModelId } from '@/utils/overlay'
import { OverlayInput } from '@/utils/overlayInput'
import { join } from '@/utils/path'
import { isWindows } from '@/utils/platform'
import { calculatePomodoroWindowLayout, formatPomodoroRemaining } from '@/utils/pomodoroDisplay'
import { ensureRuntimeLease, reportRuntimeEventQuietly } from '@/utils/runtimeTelemetry'
import { clearObject } from '@/utils/shared'
import { applySubModelInputFrame, SubModelInputCoordinator } from '@/utils/subModelRuntime'
import { TypingStatsOperationCoordinator } from '@/utils/typingStatsCoordinator'
import { executeTypingStatsMutationTransaction, requestTypingStatsStoreSave } from '@/utils/typingStatsPersistence'

const appWindow = getCurrentWebviewWindow()
let windowDisposed = false
let contextMenu: Menu | undefined
let contextMenuBusy = false
const nativeWindowListeners: Array<() => void> = []

async function stopNativeWindowListener(unlisten: () => void) {
  try {
    await unlisten()
  } catch (error) {
    logError('[window] listener cleanup failed', { windowLabel: appWindow.label, error })
  }
}

function trackNativeWindowListener(registration: Promise<() => void>) {
  void registration.then((unlisten) => {
    if (windowDisposed) void stopNativeWindowListener(unlisten)
    else nativeWindowListeners.push(unlisten)
  }).catch((error) => {
    logError('[window] listener registration failed', { windowLabel: appWindow.label, error })
  })
}

const { pixelRatio } = useDevicePixelRatio()
const documentVisibility = useDocumentVisibility()
const renderingRequested = ref(true)
const gamebarRendererSuspended = ref(false)
const overlayResourcesReady = ref<string>()
const route = useRoute()
const subModelId = typeof route.query.instance === 'string' ? route.query.instance : undefined
const isSubModel = Boolean(subModelId)
const modelStore = useModelStore()
const catStore = useCatStore()
const generalStore = useGeneralStore()
const pomodoroStore = usePomodoroStore()
const typingStatsStore = useTypingStatsStore()
const typingStatsCoordinator = new TypingStatsOperationCoordinator<TimestampedTypingInput>()
const inputCoordinator = isSubModel
  ? undefined
  : new SubModelInputCoordinator(() => modelStore.subModels.filter(instance => instance.visible))
const syncedSubModel = ref<SubModelInstance>()
const subModel = computed(() => {
  if (!subModelId) return undefined

  return syncedSubModel.value ?? modelStore.getSubModel(subModelId)
})
const activeModel = computed(() => {
  if (!subModel.value) return modelStore.currentModel

  return modelStore.models.find(model => model.id === subModel.value?.modelId)
})
const windowSettings = computed(() => subModel.value?.window ?? catStore.window)
const appearanceSettings = computed(() => subModel.value?.appearance ?? catStore.model)
const listenerSettings = computed(() => subModel.value?.listeners ?? {
  keyboard: true,
  mouse: true,
  gamepad: true,
  typingBehavior: true,
})
const gamepadEnabled = computed(() => {
  return isSubModel ? listenerSettings.value.gamepad : activeModel.value?.mode === 'gamepad'
})
const gamepadNativeDemand = computed(() => {
  if (activeModel.value?.mode === 'gamepad') return true

  return modelStore.subModels.some((instance) => {
    const model = modelStore.models.find(item => item.id === instance.modelId)

    return instance.visible && instance.listeners.gamepad && model?.mode === 'gamepad'
  })
})
const reportSubModelWindowChange = useDebounceFn((instance: SubModelInstance) => {
  if (windowDisposed) return
  void emit(LISTEN_KEY.SUB_MODEL_WINDOW_CHANGED, structuredClone(toRaw(instance)))
}, 150)
const {
  modelSize,
  handleLoad,
  handleDestroy,
  handleResize,
  handleKeyChange,
  playMotionBehavior,
  playExpressionBehavior,
} = useModel({
  currentModel: activeModel,
  mouseMirror: computed(() => appearanceSettings.value.mouseMirror),
  mouseMirrorY: computed(() => appearanceSettings.value.mouseMirrorY ?? false),
  syncWindowScale: !isSubModel,
  resizeWindow: isSubModel,
})
if (appWindow.label === WINDOW_LABEL.MAIN && !isSubModel) {
  useMicrophone(live2d, computed(() =>
    // Native visibility can change before the handoff event reaches this page.
    catStore.window.visible && (
      gamebarRendererSuspended.value
      || (catStore.overlay.enabled && overlayResourcesReady.value === activeModel.value?.id && Boolean(widgetModelId(activeModel.value)))
      || (documentVisibility.value === 'visible' && modelStore.modelReady && Boolean(modelSize.value))
    ),
  ), computed(() => activeModel.value?.id))
}

const { startListening, flushOverlayCursor, handleInputEvent: handleDeviceInputEvent, resetInputState: resetDeviceInputState } = useDevice({
  currentModel: activeModel,
  mouseMirror: computed(() => appearanceSettings.value.mouseMirror),
  mouseMirrorY: computed(() => appearanceSettings.value.mouseMirrorY ?? false),
  listeners: listenerSettings,
  enableWindowHover: !isSubModel,
  overlayActive: gamebarRendererSuspended,
  listen: !isSubModel,
  onInputEvent: (event) => {
    recordTypingStatsInput(event)
    inputCoordinator?.enqueueDevice(event)
  },
})
const { getBaseMenu, getExitMenu } = useAppMenu({
  idPrefix: `${appWindow.label}-context`,
  windowSettings,
  visible: computed(() => subModel.value?.visible ?? catStore.window.visible),
  onWindowSettingsChange: reportCurrentSubModelWindowChange,
  toggleVisibility: isSubModel ? toggleMenuVisibility : undefined,
})
const backgroundImagePath = ref<string>()
const live2dCanvas = ref<HTMLCanvasElement | null>(null)
const {
  stickActive,
  handleInputEvent: handleGamepadInputEvent,
  resetInputState: resetGamepadInputState,
  restoreInputState: restoreGamepadInputState,
} = useGamepad({
  currentModel: activeModel,
  mouseMirror: computed(() => appearanceSettings.value.mouseMirror),
  mouseMirrorY: computed(() => appearanceSettings.value.mouseMirrorY ?? false),
  enabled: gamepadEnabled,
  listen: !isSubModel,
  nativeDemand: isSubModel ? undefined : gamepadNativeDemand,
  onInputEvent: event => inputCoordinator?.enqueueGamepad(event),
})
const pressedKeyLayers = computed(() => {
  return Object.entries(modelStore.pressedKeys).flatMap(([key, layers]) => {
    return layers.map((layer, index) => ({
      key: `${key}:${index}:${layer.path}`,
      path: layer.path,
    }))
  })
})
let pendingScaleDelta = 0
let scaleFrame = 0
let resizeFrame = 0
let scalingWithShortcut = false
let scaleSyncTimer: ReturnType<typeof setTimeout> | undefined
let lastShortcutResizeAt = 0
let currentModelLoadVersion = 0
let explicitModelSwitchInProgress = false
let modelSwitchRequestInProgress = false
let pendingGamebarRendererSuspension: boolean | undefined
let pomodoroDisplayTimer: ReturnType<typeof setInterval> | undefined
const modelLoadTrigger = ref(0)
const pomodoroNow = ref(Date.now())

function applyGamebarRendererHandoff(suspended: boolean) {
  if (gamebarRendererSuspended.value === suspended) return

  gamebarRendererSuspended.value = suspended
  live2d.overlayInput = suspended ? new OverlayInput() : undefined
  if (suspended) {
    currentModelLoadVersion += 1
    handleDestroy()
    modelSize.value = undefined
    backgroundImagePath.value = undefined
    restoreGamepadInputState()
    const held = Object.values(modelStore.pressedKeys).flat()
    handleKeyChange(true, stickActive.value.left || held.some(layer => layer.type === 'left'))
    handleKeyChange(false, stickActive.value.right || held.some(layer => layer.type === 'right'))
    modelStore.modelReady = true
    logInfo('[gamebar] released the desktop Live2D renderer after widget handoff')
    return
  }

  modelLoadTrigger.value += 1
  logInfo('[gamebar] restoring the desktop Live2D renderer after widget handoff')
}

function queueGamebarRendererHandoff(requested: boolean) {
  const suspended = requested && catStore.overlay.enabled && catStore.window.visible && Boolean(widgetModelId(activeModel.value))
  if (explicitModelSwitchInProgress) {
    pendingGamebarRendererSuspension = suspended
    return
  }

  applyGamebarRendererHandoff(suspended)
}

const pomodoroLayout = computed(() => {
  if (isSubModel || !modelSize.value) return

  return calculatePomodoroWindowLayout({
    modelSize: modelSize.value,
    modelScale: windowSettings.value.scale,
    displayEnabled: pomodoroStore.settings.displayEnabled,
    displayScale: pomodoroStore.settings.displayScale,
  })
})
const pomodoroDisplayText = computed(() => formatPomodoroRemaining(pomodoroStore.getRemainingMs(pomodoroNow.value)))
const modelAspectRatio = computed(() => modelSize.value ? `${modelSize.value.width} / ${modelSize.value.height}` : '1')

const SCALE_DRAG_SENSITIVITY = 0.12
const SHORTCUT_RESIZE_INTERVAL = 33

interface TimestampedTypingInput {
  event: DeviceInputEvent
  now: Date
}

function applyTypingInput(input: TimestampedTypingInput) {
  typingStatsStore.recordInput(input.event, input.now)
}

function recordTypingStatsInput(event: DeviceInputEvent) {
  if (!isCountableTypingEvent(event)) return

  typingStatsCoordinator.record({ event, now: new Date() }, applyTypingInput)
}

function reportCurrentSubModelWindowChange() {
  const instance = subModel.value

  if (instance) {
    reportSubModelWindowChange(instance)
  }
}

async function toggleMenuVisibility() {
  const instance = subModel.value

  if (!instance) return

  instance.visible = !instance.visible
  live2d.setRenderingEnabled(instance.visible)
  await emit(LISTEN_KEY.SUB_MODEL_VISIBILITY_CHANGED, { id: instance.id, visible: instance.visible })

  if (!instance.visible) {
    await appWindow.destroy()
  }
}

function applyWindowScale(scale: number, modelSizeValue = modelSize.value) {
  if (!modelSizeValue) return

  if (isSubModel) {
    const { width, height } = modelSizeValue

    appWindow.setSize(new PhysicalSize({
      width: Math.round(width * (scale / 100)),
      height: Math.round(height * (scale / 100)),
    }))
    return
  }

  const layout = calculatePomodoroWindowLayout({
    modelSize: modelSizeValue,
    modelScale: scale,
    displayEnabled: pomodoroStore.settings.displayEnabled,
    displayScale: pomodoroStore.settings.displayScale,
  })

  appWindow.setSize(new PhysicalSize(layout.window))
}

function resolveModelSwitchTarget(request: ModelSwitchRequest) {
  const storedModel = modelStore.models.find(model => model.id === request.model.id)

  if (!storedModel) {
    throw new Error(`Model ${request.model.id} is not installed in the main window.`)
  }

  if (storedModel.path !== request.model.path) {
    logWarn('[model-switch] ignored stale model path from event snapshot', {
      requestId: request.requestId,
      modelId: storedModel.id,
      storedPath: storedModel.path,
      requestedPath: request.model.path,
    })
  }

  return storedModel
}

function acknowledgeModelSwitch(acknowledgement: ModelSwitchAcknowledgement) {
  void emitTo(WINDOW_LABEL.PREFERENCE, LISTEN_KEY.MODEL_SWITCH_APPLIED, acknowledgement)
    .then(() => logStep('model-switch', 'sent acknowledgement to preference window', acknowledgement))
    .catch(error => logError('[model-switch] failed to send acknowledgement', { ...acknowledgement, error }))
}

useTauriListen<ModelSwitchRequest>(LISTEN_KEY.MODEL_SWITCH_REQUESTED, async ({ payload }) => {
  const context = {
    requestId: payload.requestId,
    modelId: payload.model.id,
    modelPath: payload.model.path,
    modelMode: payload.model.mode,
    isPreset: payload.model.isPreset,
  }
  logInfo('[model-switch] main window received request', context)

  if (modelSwitchRequestInProgress) {
    acknowledgeModelSwitch({
      requestId: payload.requestId,
      modelId: payload.model.id,
      accepted: false,
      reason: 'Another model switch is already in progress.',
    })
    return
  }

  modelSwitchRequestInProgress = true

  try {
    const targetModel = resolveModelSwitchTarget(payload)
    const previousModel = modelStore.currentModel
    const previousModelId = modelStore.currentModelId
    const previousModelFingerprint = modelStore.currentModelFingerprint
    const previousSelectionMigrationPending = modelStore.selectionMigrationPending
    const canvas = live2dCanvas.value

    if (!canvas) throw new Error('The main model canvas is not ready.')

    explicitModelSwitchInProgress = true
    // Imported models must pass desktop initialization before the transaction can commit.
    // The normal handoff listener defers changes until after this transaction.
    if (!widgetModelId(targetModel)) applyGamebarRendererHandoff(false)
    modelStore.currentModel = targetModel
    await nextTick()

    const result = await executeModelSwitchTransaction({
      loadTarget: async () => {
        const loaded = await loadModel(targetModel, canvas, modelLoadTrigger.value)
        if (!loaded) throw new Error('The model load was superseded before it completed.')
      },
      commitSelection: () => {
        modelStore.currentModelId = targetModel.id
        modelStore.currentModelFingerprint = targetModel.fingerprint ?? null
        modelStore.selectionMigrationPending = false
      },
      persistSelection: () => requestModelStoreSave(modelStore.$state, {
        persistModelCatalog: modelStore.customModelScanSucceeded,
      }),
      rollbackSelection: async (selectionCommitted) => {
        modelStore.currentModel = previousModel
        modelStore.currentModelId = previousModelId
        modelStore.currentModelFingerprint = previousModelFingerprint
        modelStore.selectionMigrationPending = previousSelectionMigrationPending

        if (selectionCommitted) {
          await requestModelStoreSave(modelStore.$state, {
            persistModelCatalog: modelStore.customModelScanSucceeded,
          })
        }
      },
      restorePrevious: async () => {
        if (!previousModel) return
        await nextTick()
        await loadModel(previousModel, canvas, modelLoadTrigger.value)
      },
    })

    acknowledgeModelSwitch({
      requestId: payload.requestId,
      modelId: targetModel.id,
      ...result,
    })
  } catch (error) {
    logError('[model-switch] main window failed to apply request', { ...context, error })
    modelStore.modelReady = true
    acknowledgeModelSwitch({
      requestId: payload.requestId,
      modelId: payload.model.id,
      accepted: false,
      reason: String(error),
    })
  } finally {
    explicitModelSwitchInProgress = false
    modelSwitchRequestInProgress = false
    if (pendingGamebarRendererSuspension !== undefined) {
      const suspended = pendingGamebarRendererSuspension
      pendingGamebarRendererSuspension = undefined
      applyGamebarRendererHandoff(suspended)
    }
  }
})

function getTypingStatsState(): TypingStatsState {
  return {
    dailyCounts: { ...typingStatsStore.dailyCounts },
    enabled: typingStatsStore.enabled,
  }
}

function applyTypingStatsState(state: TypingStatsState) {
  typingStatsStore.dailyCounts = { ...state.dailyCounts }
  typingStatsStore.enabled = state.enabled
}

function acknowledgeTypingStatsOperation(acknowledgement: TypingStatsOperationAcknowledgement) {
  void emit(LISTEN_KEY.TYPING_STATS_OPERATION_APPLIED, acknowledgement)
    .catch(error => logError('[typing-stats] failed to send acknowledgement', {
      ...acknowledgement,
      error,
    }))
}

async function applyTypingStatsOperation(request: TypingStatsOperationRequest) {
  const context = {
    requestId: request.requestId,
    operation: request.operation,
  }

  logDebug('[typing-stats] main operation received', context)
  await waitForTypingStatsPersistenceHydration()
  logDebug('[typing-stats] main persistence hydrated', context)

  const { operation } = request
  let result: Pick<TypingStatsOperationAcknowledgement, 'accepted' | 'reason'>

  if (operation.kind === 'resume') {
    try {
      const replayedInputCount = typingStatsCoordinator.resumeInputs(operation.pauseId, applyTypingInput)

      if (replayedInputCount > 0) {
        await requestTypingStatsStoreSave(getTypingStatsState())
      }
      result = { accepted: true }
    } catch (error) {
      result = {
        accepted: false,
        reason: error instanceof Error ? error.message : String(error),
      }
    }
  } else if (operation.kind === 'flush') {
    typingStatsCoordinator.pauseInputs(operation.pauseId)

    try {
      await requestTypingStatsStoreSave(getTypingStatsState())
      result = { accepted: true }
    } catch (error) {
      typingStatsCoordinator.resumeInputs(operation.pauseId, applyTypingInput)
      result = {
        accepted: false,
        reason: error instanceof Error ? error.message : String(error),
      }
    }
  } else {
    result = await executeTypingStatsMutationTransaction({
      snapshot: getTypingStatsState,
      apply: () => {
        if (operation.kind === 'set-enabled') {
          typingStatsStore.enabled = operation.enabled
        } else {
          typingStatsStore.clearHistory()
        }
      },
      persist: () => requestTypingStatsStoreSave(getTypingStatsState()),
      restore: async (snapshot) => {
        applyTypingStatsState(snapshot)
        await requestTypingStatsStoreSave(snapshot)
      },
    })
  }

  acknowledgeTypingStatsOperation({
    requestId: request.requestId,
    state: getTypingStatsState(),
    ...result,
  })
  logInfo('[typing-stats] main operation applied', { ...context, ...result })
}

useTauriListen<TypingStatsOperationRequest>(LISTEN_KEY.TYPING_STATS_OPERATION_REQUESTED, ({ payload }) => {
  if (isSubModel) return

  void typingStatsCoordinator.run(() => applyTypingStatsOperation(payload))
    .catch((error) => {
      logError('[typing-stats] main operation failed', {
        requestId: payload.requestId,
        operation: payload.operation,
        error,
      })
      acknowledgeTypingStatsOperation({
        accepted: false,
        reason: error instanceof Error ? error.message : String(error),
        requestId: payload.requestId,
        state: getTypingStatsState(),
      })
    })
})

onMounted(async () => {
  if (!isSubModel) {
    pomodoroDisplayTimer = setInterval(() => {
      pomodoroNow.value = Date.now()
    }, 250)
    await waitForTypingStatsPersistenceHydration()
    if (windowDisposed) return
    void startListening().catch(() => undefined)
    return
  }

  trackNativeWindowListener(appWindow.onMoved(({ payload }) => {
    const instance = subModel.value

    if (windowDisposed || !instance) return

    instance.window.x = payload.x
    instance.window.y = payload.y
    reportSubModelWindowChange(instance)
  }))

  trackNativeWindowListener(appWindow.onCloseRequested(() => {
    const instance = subModel.value

    if (windowDisposed || !instance) return

    instance.visible = false
    live2d.setRenderingEnabled(false)
    void emit(LISTEN_KEY.SUB_MODEL_VISIBILITY_CHANGED, { id: instance.id, visible: false })
  }))
})

onUnmounted(() => {
  windowDisposed = true
  void contextMenu?.close().catch(error => logError('[menu] cleanup failed', { error }))
  contextMenu = undefined
  for (const unlisten of nativeWindowListeners) void stopNativeWindowListener(unlisten)
  nativeWindowListeners.length = 0
  logStep('model-load', 'window unmounted', { windowLabel: appWindow.label })
  inputCoordinator?.dispose()
  currentModelLoadVersion += 1
  handleDestroy()
  if (pomodoroDisplayTimer) clearInterval(pomodoroDisplayTimer)
})

const debouncedResize = useDebounceFn(async () => {
  await handleResize({ syncScale: !scalingWithShortcut })
}, 16)

useEventListener('resize', () => {
  debouncedResize()
})

async function loadModel(model: Model, canvas: HTMLCanvasElement, loadTrigger: number) {
  const loadVersion = ++currentModelLoadVersion
  const modelContext = {
    windowLabel: appWindow.label,
    loadVersion,
    modelId: model.id,
    modelPath: model.path,
    modelMode: model.mode,
    isPreset: model.isPreset,
    importKind: model.importKind,
    proofStatus: model.proofStatus,
    loadTrigger,
  }

  logInfo('[model-load] started', modelContext)
  logStep('model-load', 'set modelReady=false', modelContext)

  modelStore.modelReady = false

  try {
    logStep('model-load', 'prepare runtime lease', modelContext)
    await ensureRuntimeLease(model)
    logStep('model-load', 'runtime lease ready', modelContext)

    if (loadVersion !== currentModelLoadVersion) {
      logStep('model-load', 'cancelled after runtime lease preparation', {
        ...modelContext,
        currentLoadVersion: currentModelLoadVersion,
      })
      return false
    }

    if (gamebarRendererSuspended.value) {
      modelSize.value = undefined
      logStep('model-load', 'skipped desktop Live2D initialization while Game Bar owns rendering', modelContext)
    } else {
      logStep('model-load', 'initialize Live2D', modelContext)
      await handleLoad(canvas)
      logStep('model-load', 'Live2D initialized', modelContext)
    }

    if (loadVersion !== currentModelLoadVersion) {
      logStep('model-load', 'cancelled after Live2D initialization', {
        ...modelContext,
        currentLoadVersion: currentModelLoadVersion,
      })
      return false
    }

    logStep('model-load', 'report opened event', modelContext)
    reportRuntimeEventQuietly(model, 'opened')

    const path = join(model.path, 'resources', 'background.png')
    logStep('model-load', 'check background resource', { ...modelContext, path })
    const existed = await exists(path)

    if (loadVersion !== currentModelLoadVersion) {
      logStep('model-load', 'cancelled after background resource check', {
        ...modelContext,
        currentLoadVersion: currentModelLoadVersion,
      })
      return false
    }

    backgroundImagePath.value = existed ? convertFileSrc(path) : void 0
    logTrace('[model-load] background resource applied', { ...modelContext, path, exists: existed })

    clearObject([modelStore.supportKeys, modelStore.pressedKeys, modelStore.activeKeys])
    logStep('model-load', 'cleared input resource state', modelContext)

    const resourcePath = join(model.path, 'resources')
    const groups = [
      { name: 'keyboards', type: 'overlay' as const },
      { name: 'faces', type: 'overlay' as const },
      { name: 'left-keys', type: 'left' as const },
      { name: 'right-keys', type: 'right' as const },
    ]

    for await (const group of groups) {
      const groupDir = join(resourcePath, group.name)
      logStep('model-load', 'scan input resource group', { ...modelContext, group: group.name, groupDir })
      const files = await readDir(groupDir).catch(() => [])
      const imageFiles = files.filter(file => isImage(file.name))
      logDebug('[model-load] input resource group scanned', {
        ...modelContext,
        group: group.name,
        fileCount: files.length,
        imageCount: imageFiles.length,
      })
      logTrace('[model-load] input resource group files', {
        ...modelContext,
        group: group.name,
        files: imageFiles.map(file => file.name),
      })

      for (const file of imageFiles) {
        if (loadVersion !== currentModelLoadVersion) {
          logStep('model-load', 'cancelled while scanning input resources', {
            ...modelContext,
            currentLoadVersion: currentModelLoadVersion,
            group: group.name,
          })
          return false
        }

        const fileName = file.name.split('.')[0]

        modelStore.supportKeys[fileName] ??= []
        modelStore.supportKeys[fileName].push({
          path: join(groupDir, file.name),
          type: group.type,
        })
        logTrace('[model-load] registered input resource', {
          ...modelContext,
          group: group.name,
          file: file.name,
          shortcut: fileName,
          type: group.type,
        })
      }
    }
    if (loadVersion === currentModelLoadVersion && !gamebarRendererSuspended.value && model.mode === 'gamepad') {
      restoreGamepadInputState()
    }
    overlayResourcesReady.value = model.id
    logInfo('[model-load] completed', modelContext)
  } catch (error) {
    if (loadVersion !== currentModelLoadVersion) {
      logStep('model-load', 'ignored error from stale load', {
        ...modelContext,
        currentLoadVersion: currentModelLoadVersion,
        error,
      })
      return false
    }

    logError('[model-load] failed', { ...modelContext, error })
    const { message } = await import('antdv-next')
    message.error(String(error))
    throw error
  } finally {
    if (loadVersion === currentModelLoadVersion) {
      modelStore.modelReady = true
      logStep('model-load', 'set modelReady=true', modelContext)
    } else {
      logTrace('[model-load] left modelReady to newer load', {
        ...modelContext,
        currentLoadVersion: currentModelLoadVersion,
      })
    }
  }

  return true
}

watch([() => {
  const model = activeModel.value

  return model ? `${model.id}:${model.path}` : ''
}, live2dCanvas, modelLoadTrigger], async ([, canvas, loadTrigger]) => {
  const model = activeModel.value

  if (explicitModelSwitchInProgress) {
    logTrace('[model-load] watcher deferred to explicit model switch', {
      windowLabel: appWindow.label,
      modelId: model?.id,
      loadTrigger,
    })
    return
  }

  // An immediate watcher can run before the component's canvas is mounted.
  // Watching the template ref retries the current model as soon as it exists.
  if (!model || !canvas) {
    logTrace('[model-load] watcher skipped because model or canvas is unavailable', {
      windowLabel: appWindow.label,
      hasModel: Boolean(model),
      hasCanvas: Boolean(canvas),
      loadTrigger,
    })
    return
  }

  if (gamebarRendererSuspended.value) {
    logTrace('[model-load] skipped desktop renderer load while Game Bar owns rendering', {
      windowLabel: appWindow.label,
      modelId: model.id,
      loadTrigger,
    })
    return
  }

  try {
    await loadModel(model, canvas, loadTrigger)
  } catch {
    // loadModel already reports user-visible and diagnostic errors.
  }
}, { flush: 'post', immediate: true })

watch([
  () => windowSettings.value.scale,
  () => pomodoroStore.settings.displayEnabled,
  () => pomodoroStore.settings.displayScale,
  modelSize,
], ([scale, , , modelSize]) => {
  if (!modelSize) return

  cancelAnimationFrame(resizeFrame)

  resizeFrame = requestAnimationFrame(() => {
    if (scalingWithShortcut) {
      const now = performance.now()

      if (now - lastShortcutResizeAt < SHORTCUT_RESIZE_INTERVAL) return

      lastShortcutResizeAt = now
    }

    applyWindowScale(scale, modelSize)
  })
}, { immediate: true })

watch([modelStore.pressedKeys, stickActive], ([keys, stickActive]) => {
  const layers = Object.values(keys).flat()
  const hasLeft = layers.some(layer => layer.type === 'left')
  const hasRight = layers.some(layer => layer.type === 'right')

  handleKeyChange(true, stickActive.left || hasLeft)
  handleKeyChange(false, stickActive.right || hasRight)
}, { deep: true })

if (!isSubModel) {
  watch(() => catStore.window.visible, async (value) => {
    value ? showWindow() : hideWindow()
  })
}

if (isWindows && !isSubModel) {
  watch([
    () => catStore.overlay.enabled,
    () => catStore.overlay.targetFPS,
    () => catStore.window.passThrough,
    () => catStore.window.visible,
    () => overlayResourcesReady.value === activeModel.value?.id ? widgetModelId(activeModel.value) : undefined,
  ], ([enabled, targetFPS, passThrough, visible, modelId]) => {
    if (!enabled || !visible || !modelId) queueGamebarRendererHandoff(false)
    void setOverlaySession({ enabled, visible, targetFPS, passThrough, modelId })
  }, { immediate: true })

  let sending = false
  let previousFrame = ''
  watch(gamebarRendererSuspended, () => {
    previousFrame = ''
  })

  useTauriListen<CursorBounds | null>('overlay-input-tick', async ({ payload }) => {
    const input = live2d.overlayInput
    const modelId = widgetModelId(activeModel.value)
    if (sending || !input || !modelId || !catStore.window.visible || !catStore.overlay.enabled) return

    sending = true
    try {
      input.hovered = await flushOverlayCursor(payload)
      if (input !== live2d.overlayInput || modelId !== widgetModelId(activeModel.value)) return

      const { mirror, motionSound } = catStore.model
      const { opacity, radius, hideOnHover, hideOnHoverDelay } = catStore.window
      const layers = Object.values(modelStore.pressedKeys).flat()
      input.sample = live2d.lipSample
      const frame = JSON.stringify(input.snapshot(modelId, layers.map(layer => layer.path), {
        mirror,
        motionSound,
        opacity,
        radius,
        hideOnHover,
        hideOnHoverDelay,
        smoothing: getActiveMouseLookSmoothing(catStore.model),
      }))
      if (frame === previousFrame) return
      await invoke('plugin:custom-window|set_overlay_input', { frame })
      if (input === live2d.overlayInput) previousFrame = frame
    } catch (error) {
      logWarn('[gamebar] input sync failed', { error })
    } finally {
      sending = false
    }
  }, { target: WINDOW_LABEL.MAIN })

  watch(useOverlayWindowState(), (state) => {
    queueGamebarRendererHandoff(state?.gamebarRendering === true && state.modelId === widgetModelId(activeModel.value))
  })
}

watch(() => windowSettings.value.passThrough, (value) => {
  if (isWindows && !isSubModel) {
    void setPassThrough(value)
  } else {
    void appWindow.setIgnoreCursorEvents(value)
  }
}, { immediate: true })

watch(() => windowSettings.value.alwaysOnTop, setAlwaysOnTop, { immediate: true })

if (!isSubModel) {
  watch(() => generalStore.app.taskbarVisible, setTaskbarVisibility, { immediate: true })
}

watch(() => catStore.model.motionSound, live2d.setMotionSoundEnabled, { immediate: true })

watch([() => catStore.model.renderQuality, pixelRatio], ([quality, ratio]) => {
  live2d.setRenderQuality(quality, ratio)
}, { immediate: true })

watch([documentVisibility, renderingRequested, () => isSubModel ? subModel.value?.visible !== false : catStore.window.visible], ([visibility, requested, visible]) => {
  live2d.setRenderingEnabled(visibility === 'visible' && requested && visible)
}, { immediate: true })

watch(() => appearanceSettings.value.maxFPS, (fps) => {
  live2d.setMaxFPS(fps)
}, { immediate: true })

useTauriListen<{
  id: string
  motion: ModelMotionInfo
  groupId?: string
}>(LISTEN_KEY.START_MOTION, ({ payload }) => {
  playMotionBehavior(payload.id, payload.motion, payload.groupId)
})

useTauriListen<{
  id: string
  index: number
  groupId?: string
}>(LISTEN_KEY.SET_EXPRESSION, ({ payload }) => {
  playExpressionBehavior(payload.id, payload.index, payload.groupId)
})

useTauriListen<boolean>(LISTEN_KEY.SET_SUB_MODEL_RENDERING, ({ payload }) => {
  if (!isSubModel) return

  renderingRequested.value = payload
})

const subModelConfigListener = useTauriListen<SubModelInstance>(LISTEN_KEY.UPDATE_SUB_MODEL, ({ payload }) => {
  if (!isSubModel || payload.id !== subModelId) return

  syncedSubModel.value = payload
})

const subModelInputListener = useTauriListen<SubModelInputFrame>(LISTEN_KEY.SUB_MODEL_INPUT_FRAME, ({ payload }) => {
  if (!isSubModel) return

  applySubModelInputFrame(payload, {
    resetInputs: () => {
      resetDeviceInputState()
      resetGamepadInputState()
    },
    handleDevice: handleDeviceInputEvent,
    handleGamepad: handleGamepadInputEvent,
  })
})

onMounted(async () => {
  if (!isSubModel || !subModelId) return

  await Promise.all([subModelConfigListener.ready, subModelInputListener.ready])
  if (windowDisposed) return
  await emit(LISTEN_KEY.SUB_MODEL_RUNTIME_READY, { id: subModelId })
})

function handleMouseDown(event: MouseEvent) {
  if (windowSettings.value.passThrough || event.button !== 0) return

  appWindow.startDragging()
}

async function handleContextmenu(event: MouseEvent) {
  event.preventDefault()

  if (event.ctrlKey || windowDisposed || contextMenuBusy) return

  contextMenuBusy = true
  let restoreAlwaysOnTop = false
  try {
    const menu = await Menu.new({
      id: `${appWindow.label}-context-menu`,
      items: [...getBaseMenu(), { item: 'Separator' }, ...getExitMenu()],
    })
    if (windowDisposed) {
      await menu.close()
      return
    }
    const previous = contextMenu
    contextMenu = menu
    await previous?.close().catch(error => logError('[menu] cleanup failed', { error }))
    if (windowDisposed) return

    // Keep the current root alive until replacement/unmount: on Linux popup()
    // can return while the native menu is still visible.
    restoreAlwaysOnTop = isWindows && windowSettings.value.alwaysOnTop
    if (restoreAlwaysOnTop) setAlwaysOnTop(false)
    await menu.popup()
  } catch (error) {
    logError('[menu] popup failed', { error })
  } finally {
    contextMenuBusy = false
    if (restoreAlwaysOnTop && !windowDisposed) setAlwaysOnTop(windowSettings.value.alwaysOnTop)
  }
}

function handleMouseMove(event: MouseEvent) {
  const { buttons, ctrlKey, movementX, movementY } = event

  if (windowSettings.value.passThrough || buttons !== 2 || !ctrlKey) return

  pendingScaleDelta += (movementX + movementY) * SCALE_DRAG_SENSITIVITY

  if (scaleFrame) return

  scaleFrame = requestAnimationFrame(() => {
    scaleFrame = 0

    if (Math.abs(pendingScaleDelta) < 0.1) {
      pendingScaleDelta = 0
      return
    }

    const nextScale = Math.max(10, Math.min(windowSettings.value.scale + pendingScaleDelta, 500))

    pendingScaleDelta = 0
    scalingWithShortcut = true
    windowSettings.value.scale = round(nextScale)

    reportCurrentSubModelWindowChange()

    if (scaleSyncTimer) {
      clearTimeout(scaleSyncTimer)
    }

    scaleSyncTimer = setTimeout(() => {
      applyWindowScale(windowSettings.value.scale)
      scalingWithShortcut = false
    }, 120)
  })
}
</script>

<template>
  <div
    class="main-window flex flex-col overflow-hidden"
    :style="{
      opacity: windowSettings.opacity / 100,
      borderRadius: `${windowSettings.radius}%`,
    }"
  >
    <div
      class="model-area relative w-full shrink-0 overflow-hidden children:(absolute size-full)"
      :class="{ '-scale-x-100': appearanceSettings.mirror }"
      :style="{ aspectRatio: modelAspectRatio }"
      @contextmenu="handleContextmenu"
      @mousedown="handleMouseDown"
      @mousemove="handleMouseMove"
    >
      <img
        v-if="backgroundImagePath"
        class="object-cover"
        :src="backgroundImagePath"
      >

      <canvas
        id="live2dCanvas"
        ref="live2dCanvas"
      />

      <img
        v-for="{ key, path } in pressedKeyLayers"
        :key="key"
        class="object-cover"
        :src="convertFileSrc(path)"
      >

      <div
        v-show="!modelStore.modelReady"
        class="flex items-center justify-center bg-black"
      />
    </div>

    <div
      v-if="pomodoroLayout?.timer.height"
      class="timer-display w-full flex shrink-0 items-center justify-center font-semibold font-mono"
      :style="{
        height: `${pomodoroLayout.timer.height}px`,
        fontSize: `${pomodoroLayout.timer.fontSize}px`,
        lineHeight: '1',
      }"
    >
      {{ pomodoroDisplayText }}
    </div>
  </div>
</template>

<style scoped>
.timer-display {
  color: rgb(255 255 255 / 95%);
  text-shadow:
    0 1px 3px rgb(0 0 0 / 90%),
    0 0 1px rgb(0 0 0 / 100%);
}
</style>
