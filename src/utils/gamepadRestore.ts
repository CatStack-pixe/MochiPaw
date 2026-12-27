// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

interface Stick {
  x: number
  y: number
  pressed: boolean
}

interface ModelInput {
  press: (name: string) => void
  axis: (id: string, value: number) => void
  show: (id: string) => void
}

// Native input reports changes only. Reapply live state locally after model
// resources load without emitting another input event to secondary pets.
export function restoreHeldGamepadInputs(buttons: ReadonlySet<string>, sticks: { left: Stick, right: Stick }, model: ModelInput) {
  for (const name of buttons) model.press(name)
  for (const [side, stick] of [['Left', sticks.left], ['Right', sticks.right]] as const) {
    if (stick.x) model.axis(`CatParamStick${side[0]}X`, stick.x)
    if (stick.y) model.axis(`CatParamStick${side[0]}Y`, stick.y)
    if (stick.pressed) model.show(`CatParamStick${side}Down`)
    if (stick.x || stick.y || stick.pressed) model.show(`CatParamStickShow${side}Hand`)
  }
}
