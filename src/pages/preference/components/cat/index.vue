<!-- SPDX-FileCopyrightText: 2025 ayangweb
  SPDX-FileCopyrightText: 2026 InfinityXCat
  SPDX-License-Identifier: MIT AND PolyForm-Noncommercial-1.0.0
 -->

<script setup lang="ts">
import { Button, Divider, Flex, InputNumber, Select, Slider, SpaceAddon, SpaceCompact, Switch } from 'antdv-next'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { OverlayWindowState } from '@/plugins/window'

import ProListItem from '@/components/pro-list-item/index.vue'
import ProList from '@/components/pro-list/index.vue'
import { useDeviceInputStatus } from '@/composables/useDeviceInputStatus'
import { useMicrophoneControl } from '@/composables/useMicrophone'
import { returnMainWindowToScreen } from '@/composables/useWindowState'
import { getOverlayWindowState } from '@/plugins/window'
import { useCatStore } from '@/stores/cat'
import { useModelStore } from '@/stores/model'
import { microphoneControls } from '@/utils/microphone'
import {
  getActiveMouseLookSmoothing,
  MOUSE_LOOK_SMOOTHING_MAX,
  MOUSE_LOOK_SMOOTHING_MIN,
  setActiveMouseLookSmoothing,
} from '@/utils/mouseLookSmoothing'
import { MOUSE_SENSITIVITY_MAX, MOUSE_SENSITIVITY_MIN } from '@/utils/mouseSensitivity'
import { isWindows } from '@/utils/platform'
import {
  normalizeRelativeMouseSensitivity,
  RELATIVE_MOUSE_SENSITIVITY_MAX,
  RELATIVE_MOUSE_SENSITIVITY_MIN,
} from '@/utils/relativeMouse'

const catStore = useCatStore()
const modelStore = useModelStore()
const { t } = useI18n()
const { status: inputStatus } = useDeviceInputStatus()
const {
  status: microphoneStatus,
  request: requestMicrophone,
  inputs: microphoneInputs,
  selected: selectedMicrophone,
  select: selectMicrophone,
} = useMicrophoneControl()
const microphoneOptions = computed(() => [
  { value: 0, label: t('pages.preference.cat.microphone.systemDefault') },
  ...microphoneInputs.value.map(({ value, label }, index) => ({
    value,
    label: label || t('pages.preference.cat.microphone.unnamed', { number: index + 1 }),
  })),
])
const microphoneEnabled = computed(() => microphoneStatus.value === 'active' || microphoneStatus.value === 'requesting')
const overlayRuntime = ref<OverlayWindowState>()
let overlayRuntimeTimer: number | undefined

const mouseLookSmoothing = computed<number>({
  get: () => getActiveMouseLookSmoothing(catStore.model),
  set: value => setActiveMouseLookSmoothing(catStore.model, value),
})

const relativeMouseSensitivity = computed<number>({
  get: () => normalizeRelativeMouseSensitivity(catStore.model.relativeMouseSensitivity),
  set: (value) => {
    catStore.model.relativeMouseSensitivity = normalizeRelativeMouseSensitivity(value)
  },
})

const hideOnHoverSupported = computed(() => inputStatus.value?.hoverSupported !== false)
const overlayBackendOptions = computed(() => [
  { value: 'desktop', label: t('pages.preference.cat.labels.overlayDesktop') },
  { value: 'gamebar', label: t('pages.preference.cat.labels.overlayGameBar') },
])
const overlayRuntimeStatus = computed(() => {
  if (!catStore.overlay.enabled) return undefined

  const state = overlayRuntime.value
  if (!state || state.backend !== catStore.overlay.backend) return undefined

  if (catStore.overlay.backend === 'gamebar') {
    if (state.gamebarRendering) return t('pages.preference.cat.hints.overlayGameBarActive')
    if (state.backendActive) return t('pages.preference.cat.hints.overlayDesktopActive')
    if (state.error) return t('pages.preference.cat.hints.overlayGameBarUnavailable')
  } else if (state.backendActive) {
    return t('pages.preference.cat.hints.overlayDesktopActive')
  }

  return t('pages.preference.cat.hints.overlayWaiting')
})

watch(hideOnHoverSupported, (supported) => {
  if (!supported) catStore.window.hideOnHover = false
}, { immediate: true })

let refreshingOverlay = false
async function refreshOverlayRuntime() {
  if (refreshingOverlay || !catStore.overlay.enabled) return
  refreshingOverlay = true
  try {
    overlayRuntime.value = await getOverlayWindowState()
  } finally {
    refreshingOverlay = false
  }
}

onMounted(() => {
  if (!isWindows) return
  void refreshOverlayRuntime()
  overlayRuntimeTimer = window.setInterval(() => {
    void refreshOverlayRuntime()
  }, 1000)
})

onUnmounted(() => {
  if (overlayRuntimeTimer) window.clearInterval(overlayRuntimeTimer)
  overlayRuntimeTimer = undefined
})

async function handleReturnToScreen() {
  await returnMainWindowToScreen()
}

const typingBehaviorGroupOptions = computed(() => {
  if (!modelStore.currentModel) {
    return [{
      label: 'default',
      value: 'default',
    }]
  }

  const groups = modelStore.behaviorGroups[modelStore.currentModel.id] ?? []

  return (groups.length ? groups : [{ id: 'default', name: 'default' }]).map(group => ({
    label: group.name || group.id,
    value: group.id,
  }))
})
</script>

<template>
  <ProList :title="$t('pages.preference.cat.labels.modelSettings')">
    <ProListItem
      :description="$t('pages.preference.cat.hints.windowRelativeMouseLook')"
      :title="$t('pages.preference.cat.labels.windowRelativeMouseLook')"
    >
      <Switch v-model:checked="catStore.model.windowRelativeMouseLook" />
    </ProListItem>

    <ProListItem
      :description="$t('pages.preference.cat.hints.mirrorMode')"
      :title="$t('pages.preference.cat.labels.mirrorMode')"
    >
      <Switch v-model:checked="catStore.model.mirror" />
    </ProListItem>

    <ProListItem
      :description="$t('pages.preference.cat.hints.mouseMirror')"
      :title="$t('pages.preference.cat.labels.mouseMirrorX')"
    >
      <Switch v-model:checked="catStore.model.mouseMirror" />
    </ProListItem>

    <ProListItem
      :description="$t('pages.preference.cat.hints.mouseMirrorY')"
      :title="$t('pages.preference.cat.labels.mouseMirrorY')"
    >
      <Switch v-model:checked="catStore.model.mouseMirrorY" />
    </ProListItem>

    <ProListItem
      :description="$t('pages.preference.cat.hints.mouseSensitivity')"
      :title="$t('pages.preference.cat.labels.mouseSensitivity')"
      vertical
    >
      <Flex
        align="center"
        class="gap-4"
      >
        <Slider
          v-model:value="catStore.model.mouseSensitivity"
          class="flex-1 m-0!"
          :max="MOUSE_SENSITIVITY_MAX"
          :min="MOUSE_SENSITIVITY_MIN"
          :tooltip="{
            formatter(value) {
              return `${value}%`
            },
          }"
        />

        <SpaceCompact>
          <InputNumber
            v-model:value="catStore.model.mouseSensitivity"
            class="w-24"
            :max="MOUSE_SENSITIVITY_MAX"
            :min="MOUSE_SENSITIVITY_MIN"
          />

          <SpaceAddon>%</SpaceAddon>
        </SpaceCompact>
      </Flex>
    </ProListItem>

    <ProListItem
      :description="$t('pages.preference.cat.hints.relativeMouseSensitivity')"
      :title="$t('pages.preference.cat.labels.relativeMouseSensitivity')"
      vertical
    >
      <Flex
        align="center"
        class="gap-4"
      >
        <Slider
          v-model:value="relativeMouseSensitivity"
          class="flex-1 m-0!"
          :max="RELATIVE_MOUSE_SENSITIVITY_MAX"
          :min="RELATIVE_MOUSE_SENSITIVITY_MIN"
          :step="0.05"
          :tooltip="{
            formatter(value) {
              return `${value}×`
            },
          }"
        />

        <SpaceCompact>
          <InputNumber
            v-model:value="relativeMouseSensitivity"
            class="w-24"
            :max="RELATIVE_MOUSE_SENSITIVITY_MAX"
            :min="RELATIVE_MOUSE_SENSITIVITY_MIN"
            :precision="2"
            :step="0.05"
          />

          <SpaceAddon>×</SpaceAddon>
        </SpaceCompact>
      </Flex>
    </ProListItem>

    <ProListItem
      :description="$t('pages.preference.cat.hints.mouseLookSmoothing')"
      :title="$t('pages.preference.cat.labels.mouseLookSmoothing')"
      vertical
    >
      <Flex
        align="center"
        class="gap-4"
      >
        <Slider
          v-model:value="mouseLookSmoothing"
          class="flex-1 m-0!"
          :max="MOUSE_LOOK_SMOOTHING_MAX"
          :min="MOUSE_LOOK_SMOOTHING_MIN"
          :tooltip="{
            formatter(value) {
              return `${value}%`
            },
          }"
        />

        <SpaceCompact>
          <InputNumber
            v-model:value="mouseLookSmoothing"
            class="w-24"
            :max="MOUSE_LOOK_SMOOTHING_MAX"
            :min="MOUSE_LOOK_SMOOTHING_MIN"
          />

          <SpaceAddon>%</SpaceAddon>
        </SpaceCompact>
      </Flex>
    </ProListItem>

    <ProListItem
      :description="$t('pages.preference.cat.hints.ignoreMouse')"
      :title="$t('pages.preference.cat.labels.ignoreMouse')"
    >
      <Switch v-model:checked="catStore.model.ignoreMouse" />
    </ProListItem>

    <ProListItem
      :description="$t('pages.preference.cat.hints.motionSound')"
      :title="$t('pages.preference.cat.labels.motionSound')"
    >
      <Switch v-model:checked="catStore.model.motionSound" />
    </ProListItem>

    <ProListItem
      :description="$t('pages.preference.cat.hints.behavior')"
      :title="$t('pages.preference.cat.labels.behavior')"
    >
      <Switch v-model:checked="catStore.model.behavior" />
    </ProListItem>

    <ProListItem
      :description="$t('pages.preference.cat.hints.typingExpression')"
      :title="$t('pages.preference.cat.labels.typingExpression')"
    >
      <Flex align="center">
        <Switch v-model:checked="catStore.model.typingExpression" />

        <Flex
          align="center"
          class="overflow-hidden transition-all"
          :class="[catStore.model.typingExpression ? 'w-100 opacity-100' : 'w-0 opacity-0']"
        >
          <Divider type="vertical" />

          <SpaceCompact class="mr-2">
            <InputNumber
              v-model:value="catStore.model.typingExpressionMinDelay"
              class="w-18"
              :max="catStore.model.typingExpressionMaxDelay"
              :min="0"
              :step="0.1"
            />

            <SpaceAddon>-</SpaceAddon>

            <InputNumber
              v-model:value="catStore.model.typingExpressionMaxDelay"
              class="w-18"
              :min="catStore.model.typingExpressionMinDelay"
              :step="0.1"
            />

            <SpaceAddon>s</SpaceAddon>
          </SpaceCompact>

          <Select
            v-model:value="catStore.model.typingBehaviorGroup"
            class="w-34"
            :options="typingBehaviorGroupOptions"
            :placeholder="$t('pages.preference.cat.labels.typingBehaviorGroup')"
          />
        </Flex>
      </Flex>
    </ProListItem>

    <ProListItem
      v-if="isWindows"
      :description="$t('pages.preference.cat.hints.autoReleaseDelay')"
      :title="$t('pages.preference.cat.labels.autoReleaseDelay')"
    >
      <SpaceCompact>
        <InputNumber
          v-model:value="catStore.model.autoReleaseDelay"
          class="w-20"
        />

        <SpaceAddon>s</SpaceAddon>
      </SpaceCompact>
    </ProListItem>

    <ProListItem
      :description="$t('pages.preference.cat.hints.maxFPS')"
      :title="$t('pages.preference.cat.labels.maxFPS')"
    >
      <InputNumber
        v-model:value="catStore.model.maxFPS"
        class="w-20"
        :min="0"
      />
    </ProListItem>

    <ProListItem
      :description="$t('pages.preference.cat.hints.renderQuality')"
      :title="$t('pages.preference.cat.labels.renderQuality')"
    >
      <Select
        v-model:value="catStore.model.renderQuality"
        class="w-44"
        :options="[
          { value: 'economy', label: $t('pages.preference.cat.labels.qualityEconomy') },
          { value: 'balanced', label: $t('pages.preference.cat.labels.qualityBalanced') },
          { value: 'native', label: $t('pages.preference.cat.labels.qualityNative') },
        ]"
      />
    </ProListItem>
  </ProList>

  <ProList :title="$t('pages.preference.cat.microphone.title')">
    <ProListItem :title="$t('pages.preference.cat.microphone.enable')">
      <template #description>
        {{ $t('pages.preference.cat.microphone.privacy') }}
        <div
          class="text-color mt-1"
          role="status"
        >
          {{ $t(`pages.preference.cat.microphone.${microphoneStatus}`) }}
        </div>
      </template>
      <Switch
        :aria-label="$t('pages.preference.cat.microphone.enable')"
        :checked="microphoneEnabled"
        @change="value => requestMicrophone(value ? 'start' : 'stop')"
      />
    </ProListItem>
    <ProListItem
      v-if="microphoneStatus === 'active' && microphoneInputs.length"
      :title="$t('pages.preference.cat.microphone.device')"
    >
      <Select
        :aria-label="$t('pages.preference.cat.microphone.device')"
        class="w-64"
        :options="microphoneOptions"
        :value="selectedMicrophone"
        @change="selectMicrophone"
      />
    </ProListItem>
    <ProListItem
      v-if="microphoneStatus === 'disconnected'"
      :title="$t('pages.preference.cat.microphone.device')"
    >
      <Button @click="requestMicrophone('start')">
        {{ $t('pages.preference.cat.microphone.retry') }}
      </Button>
      <Button
        v-if="selectedMicrophone"
        @click="selectMicrophone(0)"
      >
        {{ $t('pages.preference.cat.microphone.useDefault') }}
      </Button>
    </ProListItem>
    <template v-if="microphoneEnabled">
      <ProListItem
        v-for="(limits, key) in microphoneControls"
        :key="key"
        :title="$t(`pages.preference.cat.microphone.${key}`)"
      >
        <Slider
          v-model:value="catStore.microphone[key]"
          class="w-50"
          :max="limits.max"
          :min="limits.min"
        />
        <span class="w-14 text-right tabular-nums">
          {{ catStore.microphone[key] }}{{ key === 'threshold' ? '%' : key === 'smoothing' ? ' ms' : '×' }}
        </span>
      </ProListItem>
    </template>
  </ProList>

  <ProList :title="$t('pages.preference.cat.labels.windowSettings')">
    <ProListItem
      :description="$t('pages.preference.cat.hints.overlayEnabled')"
      :title="$t('pages.preference.cat.labels.overlayEnabled')"
    >
      <Switch v-model:checked="catStore.overlay.enabled" />
    </ProListItem>

    <ProListItem
      v-if="isWindows"
      :description="$t('pages.preference.cat.hints.overlayBackend')"
      :title="$t('pages.preference.cat.labels.overlayBackend')"
      vertical
    >
      <Select
        v-model:value="catStore.overlay.backend"
        class="w-44"
        :options="overlayBackendOptions"
      />
      <div
        v-if="overlayRuntimeStatus"
        class="mt-2 text-xs opacity-75"
      >
        {{ overlayRuntimeStatus }}
      </div>
    </ProListItem>

    <ProListItem
      :description="$t('pages.preference.cat.hints.overlayFPS')"
      :title="$t('pages.preference.cat.labels.overlayFPS')"
      vertical
    >
      <Select
        v-model:value="catStore.overlay.targetFPS"
        class="w-32"
        :options="[
          { label: '60 FPS', value: 60 },
          { label: '90 FPS', value: 90 },
          { label: '120 FPS', value: 120 },
        ]"
      />
    </ProListItem>

    <ProListItem
      :description="$t('pages.preference.cat.hints.passThrough')"
      :title="$t('pages.preference.cat.labels.passThrough')"
    >
      <Switch v-model:checked="catStore.window.passThrough" />
    </ProListItem>

    <ProListItem
      :description="$t('pages.preference.cat.hints.alwaysOnTop')"
      :title="$t('pages.preference.cat.labels.alwaysOnTop')"
    >
      <Switch v-model:checked="catStore.window.alwaysOnTop" />
    </ProListItem>

    <ProListItem
      v-if="isWindows"
      :description="$t('pages.preference.cat.hints.gameMode')"
      :title="$t('pages.preference.cat.labels.gameMode')"
      vertical
    >
      <Flex
        align="center"
        class="gap-3"
      >
        <Switch v-model:checked="catStore.window.gameMode.enabled" />

        <Select
          v-model:value="catStore.window.gameMode.processes"
          class="min-w-70 flex-1"
          mode="tags"
          :placeholder="$t('pages.preference.cat.labels.gameProcesses')"
          :token-separators="[',', ';']"
        />
      </Flex>
    </ProListItem>

    <ProListItem
      :description="hideOnHoverSupported ? $t('pages.preference.cat.hints.hideOnHover') : $t('pages.preference.cat.hints.hideOnHoverWayland')"
      :title="$t('pages.preference.cat.labels.hideOnHover')"
    >
      <Flex align="center">
        <Switch
          v-model:checked="catStore.window.hideOnHover"
          :disabled="!hideOnHoverSupported"
        />

        <Flex
          align="center"
          class="overflow-hidden transition-all"
          :class="[catStore.window.hideOnHover ? 'w-28 opacity-100' : 'w-0 opacity-0']"
        >
          <Divider type="vertical" />

          <SpaceCompact>
            <InputNumber
              v-model:value="catStore.window.hideOnHoverDelay"
              class="w-16"
              :min="0"
            />

            <SpaceAddon>s</SpaceAddon>
          </SpaceCompact>
        </Flex>
      </Flex>
    </ProListItem>

    <ProListItem
      :description="$t('pages.preference.cat.hints.returnToScreen')"
      :title="$t('pages.preference.cat.labels.returnToScreen')"
    >
      <Button @click="handleReturnToScreen">
        {{ $t('pages.preference.cat.labels.returnToScreen') }}
      </Button>
    </ProListItem>

    <ProListItem
      :description="$t('pages.preference.cat.hints.windowSize')"
      :title="$t('pages.preference.cat.labels.windowSize')"
      vertical
    >
      <Flex
        align="center"
        class="gap-4"
      >
        <Slider
          v-model:value="catStore.window.scale"
          class="flex-1 m-0!"
          :max="500"
          :min="10"
          :tooltip="{
            formatter(value) {
              return `${value}%`
            },
          }"
        />

        <SpaceCompact>
          <InputNumber
            v-model:value="catStore.window.scale"
            class="w-24"
            :max="500"
            :min="10"
          />

          <SpaceAddon>%</SpaceAddon>
        </SpaceCompact>
      </Flex>
    </ProListItem>

    <ProListItem :title="$t('pages.preference.cat.labels.windowRadius')">
      <SpaceCompact>
        <InputNumber
          v-model:value="catStore.window.radius"
          class="w-20"
          :min="0"
        />

        <SpaceAddon>%</SpaceAddon>
      </SpaceCompact>
    </ProListItem>

    <ProListItem
      :title="$t('pages.preference.cat.labels.opacity')"
      vertical
    >
      <Slider
        v-model:value="catStore.window.opacity"
        class="m-0!"
        :max="100"
        :min="10"
        :tooltip="{
          formatter(value) {
            return `${value}%`
          },
        }"
      />
    </ProListItem>
  </ProList>
</template>
