// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

export interface OverlayInputFrame {
  modelId: string
  params: Record<string, number>
  hovered?: boolean
  look?: [number, number]
  layers: string[]
  motion?: { group: string, index: number, seq: number }
  expression?: number | null
  mouth?: number
  appearance: {
    mirror: boolean
    opacity: number
    radius: number
    hideOnHover: boolean
    hideOnHoverDelay: number
    smoothing: number
    motionSound: boolean
  }
}

// Only packaged image names cross the bridge. Never forward local paths or raw device events.
export function resourceLayers(paths: string[]) {
  return paths.flatMap((path) => {
    const match = path.replace(/\\/g, '/').match(/\/resources\/((?:left-keys|right-keys|keyboards|faces)\/[^/]+\.(?:png|webp|jpg|jpeg))$/i)
    return match ? [match[1]] : []
  }).slice(0, 24)
}

export class OverlayInput {
  private readonly params: Record<string, number> = {}
  private readonly pulses = new Set<string>()
  private readonly flashes = new Set<string>()
  private seq = 0
  private motion?: OverlayInputFrame['motion']
  expression: number | null = null
  hovered?: boolean
  look?: [number, number]
  sample?: () => number

  parameter(id: string, value: number | boolean) {
    if (!/^(?:CatParam|ParamMouse(?:Left|Right)Down)/.test(id)) return
    if (value === true) this.pulses.add(id)
    this.params[id] = Number(value)
  }

  highlight(paths: string[]) {
    for (const path of resourceLayers(paths)) this.flashes.add(path)
  }

  play(group: string, index: number) {
    this.motion = { group, index, seq: ++this.seq }
  }

  snapshot(modelId: string, paths: string[], appearance: OverlayInputFrame['appearance']): OverlayInputFrame {
    // Retain a down/up pair that happened entirely between two native ticks.
    const params = { ...this.params }
    for (const id of this.pulses) params[id] = 1
    this.pulses.clear()
    const layers = [...new Set([...resourceLayers(paths), ...this.flashes])].slice(0, 24)
    this.flashes.clear()
    return {
      modelId,
      params,
      layers,
      appearance,
      look: this.look,
      hovered: this.hovered,
      motion: this.motion,
      expression: this.expression,
      mouth: this.sample?.(),
    }
  }
}
