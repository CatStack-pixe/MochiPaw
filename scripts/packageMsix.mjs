// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

// Packages the desktop app for Microsoft Store as an MSIX: the same release
// executable and resources as the installer and the portable zip.
//
//   node scripts/packageMsix.mjs [--skip-build] [--version 1.2.3.0]
//
// The package is unsigned. Partner Center signs Store uploads; to sideload it
// for testing, sign it with a certificate whose subject matches Publisher.
// MOCHIPAW_STORE_IDENTITY_NAME, _PUBLISHER and _PUBLISHER_DISPLAY_NAME (from
// Partner Center > Product identity) set the Store identity.

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { argv, env, pid, platform } from 'node:process'

import { readStoreIdentity } from './gameBarStoreManifest.mjs'
import { desktopManifest, explicitMsixVersion, findMakeAppx, MSIX_LOGOS, msixVersion } from './msixPackage.mjs'
import { buildReleaseExecutable, packageJson, productName, rootDir, runFile, stageApplication } from './windowsAppStage.mjs'

if (platform !== 'win32') {
  throw new Error('MSIX packaging requires Windows.')
}

const versionIndex = argv.indexOf('--version')
const version = versionIndex === -1
  ? msixVersion(packageJson.version)
  : explicitMsixVersion(argv[versionIndex + 1])
const identity = readStoreIdentity(env, 'MOCHIPAW_STORE')
if (!identity?.name) {
  console.warn(
    'No Partner Center identity in MOCHIPAW_STORE_*; building with the template identity. '
    + 'Partner Center will reject this upload until the reserved identity is provided.',
  )
}
const template = readFileSync(resolve(rootDir, 'src-tauri/packaging/windows/msix/AppxManifest.xml'), 'utf8')
// `pnpm build:icon` generates the logos; they are not tracked.
const missingLogos = MSIX_LOGOS.filter(logo => !existsSync(resolve(rootDir, 'src-tauri/icons', logo)))
if (missingLogos.length) {
  throw new Error(`Missing generated icons (${missingLogos.join(', ')}). Run \`pnpm build:icon\` first.`)
}
const manifest = desktopManifest(template, { version, identity })
const makeAppx = findMakeAppx(env)

const build = buildReleaseExecutable({ skipBuild: argv.includes('--skip-build') })
const outputDir = resolve(build.releaseDir, 'bundle', 'msix')
const outputPath = resolve(outputDir, `${productName}_${version}_x64.msix`)
const stageRootDir = resolve(tmpdir(), `${packageJson.name}-msix-${pid}`)
const stageDir = resolve(stageRootDir, productName)

try {
  stageApplication(stageDir, build)

  const imagesDir = resolve(stageDir, 'Images')
  mkdirSync(imagesDir, { recursive: true })
  for (const logo of MSIX_LOGOS) {
    cpSync(resolve(rootDir, 'src-tauri/icons', logo), resolve(imagesDir, logo))
  }

  // The bundled models include MIT-licensed BongoCat material.
  const legalDir = resolve(stageDir, 'legal')
  mkdirSync(legalDir, { recursive: true })
  cpSync(resolve(rootDir, 'LICENSE'), resolve(legalDir, 'LICENSE.txt'))
  cpSync(resolve(rootDir, 'NOTICE.md'), resolve(legalDir, 'NOTICE.md'))

  writeFileSync(resolve(stageDir, 'AppxManifest.xml'), manifest)

  mkdirSync(outputDir, { recursive: true })
  rmSync(outputPath, { force: true })
  runFile(makeAppx, ['pack', '/o', '/h', 'SHA256', '/d', stageDir, '/p', outputPath])
} finally {
  rmSync(stageRootDir, { recursive: true, force: true })
}

console.log(`MSIX package created: ${outputPath}`)
