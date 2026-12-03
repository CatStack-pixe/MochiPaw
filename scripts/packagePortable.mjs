// SPDX-FileCopyrightText: 2025 ayangweb
// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: MIT AND PolyForm-Noncommercial-1.0.0

import { existsSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { arch, argv, pid, platform } from 'node:process'

import {
  buildReleaseExecutable,
  packageJson,
  productName,
  quotePowerShell,
  runPowerShell,
  stageApplication,
} from './windowsAppStage.mjs'

const targetIndex = argv.indexOf('--target')
const target = targetIndex === -1 ? undefined : argv[targetIndex + 1]
const stageRootDir = resolve(tmpdir(), `${packageJson.name}-portable-${pid}`)
const stageDir = resolve(stageRootDir, productName)
const archiveName = `${productName}_${packageJson.version}_windows_${arch}_portable.zip`
const portableMarkerName = '.mochipaw-portable'
const skipBuild = argv.includes('--skip-build')

if (targetIndex !== -1 && !target) {
  throw new Error('The --target option requires a Rust target triple.')
}

if (platform !== 'win32') {
  throw new Error('Portable zip packaging is currently configured for Windows builds only.')
}

const build = buildReleaseExecutable({ target, skipBuild })
const bundleDir = resolve(build.releaseDir, 'bundle', 'portable')
const archivePath = resolve(bundleDir, archiveName)

mkdirSync(bundleDir, { recursive: true })
stageApplication(stageDir, build)
writeFileSync(resolve(stageDir, portableMarkerName), '')

if (existsSync(archivePath)) {
  unlinkSync(archivePath)
}

runPowerShell(`Compress-Archive -LiteralPath ${quotePowerShell(stageDir)} -DestinationPath ${quotePowerShell(archivePath)} -Force`)

rmSync(stageRootDir, { recursive: true, force: true })

console.log(`Portable archive created: ${archivePath}`)
