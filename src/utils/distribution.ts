// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import { invoke } from '@tauri-apps/api/core'

import type { UpdateCapability } from '@/utils/updateFlow'

type CapabilityReader = () => Promise<UpdateCapability>

let storePackage: Promise<boolean> | undefined

/**
 * Whether this copy was installed from Microsoft Store. Store installs are
 * updated by the Store and cannot restart themselves as administrator.
 */
export function isStorePackage(
  readCapability: CapabilityReader = () => invoke<UpdateCapability>('get_update_capability'),
) {
  storePackage ??= readCapability()
    .then(capability => capability.installStrategy === 'store')
    .catch(() => {
      // Ask again next time instead of caching a transient failure.
      storePackage = undefined
      return false
    })
  return storePackage
}

export function resetStorePackageCacheForTests() {
  storePackage = undefined
}
