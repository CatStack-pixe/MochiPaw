// SPDX-FileCopyrightText: 2025 ayangweb
// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: MIT AND PolyForm-Noncommercial-1.0.0

// Builds the Windows release executable and lays out the files it needs at
// runtime. Shared by the portable zip and the Microsoft Store (MSIX) package.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { execPath } from 'node:process'
import { fileURLToPath } from 'node:url'

export const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const packageJson = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf-8'))
const tauriConfig = JSON.parse(readFileSync(resolve(rootDir, 'src-tauri', 'tauri.conf.json'), 'utf-8'))
export const productName = tauriConfig.productName ?? packageJson.name

const tauriCliPath = resolve(rootDir, 'node_modules', '@tauri-apps', 'cli', 'tauri.js')
const sourceAssetsDir = resolve(rootDir, 'src-tauri', 'assets')
const binaryName = `${productName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}.exe`

export function quotePowerShell(value) {
  return `'${value.replace(/'/g, '\'\'')}'`
}

export function runFile(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: rootDir,
    stdio: 'inherit',
  })

  if (result.status && !options.allowFailure) {
    throw new Error(`Command failed with exit code ${result.status}: ${command}`)
  }

  if (result.error && !options.allowFailure) {
    throw result.error
  }

  return result
}

export function runPowerShell(command) {
  return runFile('powershell.exe', [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-Command',
    command,
  ])
}

function copyIfExists(from, to) {
  if (!existsSync(from)) return

  mkdirSync(dirname(to), { recursive: true })
  runPowerShell(`Copy-Item -LiteralPath ${quotePowerShell(from)} -Destination ${quotePowerShell(to)} -Recurse -Force`)
}

/** Paths of the release build for an optional Rust target triple. */
export function releasePaths(target) {
  const targetDir = target ? resolve(rootDir, 'target', target) : resolve(rootDir, 'target')
  const releaseDir = resolve(targetDir, 'release')
  return {
    releaseDir,
    exePath: resolve(releaseDir, binaryName),
    legacyExePath: resolve(releaseDir, `${packageJson.name}.exe`),
  }
}

/**
 * Builds the release executable without installers and returns its path.
 * With `skipBuild` the existing build output is used.
 */
export function buildReleaseExecutable({ target, skipBuild = false } = {}) {
  const { releaseDir, exePath, legacyExePath } = releasePaths(target)
  const noBundleConfigPath = resolve(rootDir, 'target', 'portable-tauri.conf.json')

  mkdirSync(dirname(noBundleConfigPath), { recursive: true })
  writeFileSync(noBundleConfigPath, JSON.stringify({
    build: {
      beforeBuildCommand: 'pnpm build:vite',
    },
  }, null, 2))

  if (!skipBuild) {
    rmSync(exePath, { force: true })
    rmSync(legacyExePath, { force: true })
    const args = ['build', '--no-bundle']

    if (target) args.push('--target', target)
    args.push('--config', noBundleConfigPath)

    runFile(execPath, [tauriCliPath, ...args])
  }

  const builtExePath = existsSync(exePath) ? exePath : legacyExePath

  if (!existsSync(builtExePath)) {
    throw new Error(`Release executable was not found: ${exePath}`)
  }

  return { releaseDir, executable: builtExePath }
}

/** Copies the executable as `<productName>.exe` and its runtime resources. */
export function stageApplication(stageDir, { releaseDir, executable }) {
  mkdirSync(stageDir, { recursive: true })
  runPowerShell(`Copy-Item -LiteralPath ${quotePowerShell(executable)} -Destination ${quotePowerShell(resolve(stageDir, `${productName}.exe`))} -Force`)
  copyIfExists(resolve(sourceAssetsDir, 'tray.png'), resolve(stageDir, 'assets', 'tray.png'))
  copyIfExists(resolve(sourceAssetsDir, 'models'), resolve(stageDir, 'assets', 'models'))
  copyIfExists(resolve(releaseDir, 'resources'), resolve(stageDir, 'resources'))
}
