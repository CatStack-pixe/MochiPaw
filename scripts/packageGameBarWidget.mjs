import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import { argv, env } from 'node:process'
import { fileURLToPath } from 'node:url'

import { readStoreIdentity, storeManifest } from './gameBarStoreManifest.mjs'

// `--store` builds the .msixupload that Partner Center accepts instead of the
// sideload .msix. The Partner Center identity is read from GAMEBAR_STORE_*
// environment variables and only applied to the manifest for this build.
const storeMode = argv.slice(2).includes('--store')

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dist = resolve(root, 'dist')
const widgetRoot = resolve(root, 'windows/gamebar-widget')
const webRoot = resolve(widgetRoot, 'Web')
const modelRoot = resolve(root, 'src-tauri/assets/models')
const bridgeProject = resolve(widgetRoot, 'Bridge/MochiPaw.GameBarBridge.csproj')
const bridgeOutput = resolve(widgetRoot, 'GameBar/Bridge')
const packageOutput = resolve(widgetRoot, storeMode ? 'GameBar/StorePackages' : 'GameBar/Packages')
const manifestPath = resolve(widgetRoot, 'Package.appxmanifest')
const webRelative = relative(widgetRoot, webRoot)

if (webRelative.startsWith(`..${sep}`) || resolve(widgetRoot, webRelative) !== webRoot) {
  throw new Error('Refusing to write Game Bar web assets outside the widget project.')
}

const gameBarEntry = resolve(dist, 'src/gamebar/index.html')
if (!statSync(dist, { throwIfNoEntry: false })?.isDirectory() || !statSync(gameBarEntry, { throwIfNoEntry: false })?.isFile()) {
  throw new Error('Vite output is missing the Game Bar entry. Run `pnpm build:vite` first.')
}

mkdirSync(webRoot, { recursive: true })
cpSync(dist, webRoot, { recursive: true, force: true })

const packagedModels = resolve(webRoot, 'gamebar-assets/models')
mkdirSync(packagedModels, { recursive: true })

for (const modelId of ['standard', 'keyboard', 'gamepad']) {
  const source = resolve(modelRoot, modelId)
  if (!statSync(source, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Preset model is missing: ${source}`)
  }
  cpSync(source, resolve(packagedModels, modelId), { recursive: true, force: true })
}

// The bundled models and parts of the widget are MIT-licensed BongoCat material,
// so the package has to carry the license and attribution notices.
const legalRoot = resolve(webRoot, 'legal')
mkdirSync(legalRoot, { recursive: true })
cpSync(resolve(root, 'LICENSE'), resolve(legalRoot, 'LICENSE.txt'))
cpSync(resolve(root, 'NOTICE.md'), resolve(legalRoot, 'NOTICE.md'))

mkdirSync(bridgeOutput, { recursive: true })
const publish = spawnSync('dotnet', [
  'publish',
  bridgeProject,
  '--configuration',
  'Release',
  '--output',
  bridgeOutput,
], { cwd: root, stdio: 'inherit' })
if (publish.error) throw publish.error
if (publish.status !== 0) throw new Error(`Game Bar bridge publish failed with exit code ${publish.status}`)
if (!statSync(resolve(bridgeOutput, 'MochiPaw.GameBarBridge.exe'), { throwIfNoEntry: false })?.isFile()) {
  throw new Error('Game Bar bridge publish did not produce MochiPaw.GameBarBridge.exe.')
}

const vswhere = resolve(
  env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)',
  'Microsoft Visual Studio/Installer/vswhere.exe',
)
const msbuild = env.MSBUILD_EXE
  ?? (() => {
    if (!statSync(vswhere, { throwIfNoEntry: false })?.isFile()) return undefined

    const result = spawnSync(vswhere, ['-products', '*', '-latest', '-find', 'MSBuild/**/Bin/MSBuild.exe'], {
      encoding: 'utf8',
    })
    return result.stdout?.trim().split(/\r?\n/).find(Boolean)
  })()

if (!msbuild || !statSync(msbuild, { throwIfNoEntry: false })?.isFile()) {
  throw new Error(
    'Visual Studio MSBuild with the Universal Windows Platform workload is required to produce the Game Bar package.',
  )
}

const originalManifest = readFileSync(manifestPath, 'utf8')
let buildManifest = originalManifest
if (storeMode) {
  const identity = readStoreIdentity(env)
  if (!identity?.name) {
    console.warn(
      'No Partner Center identity in GAMEBAR_STORE_*; building with the manifest identity. '
      + 'Partner Center will reject this upload until the reserved identity is provided.',
    )
  }
  buildManifest = storeManifest(originalManifest, identity)
}

const packagingArguments = storeMode
  ? ['/p:AppxBundle=Always', '/p:AppxBundlePlatforms=x64', '/p:UapAppxPackageBuildMode=StoreUpload']
  : ['/p:AppxBundle=Never', '/p:UapAppxPackageBuildMode=SideloadOnly']

mkdirSync(packageOutput, { recursive: true })
let buildWidget
if (buildManifest !== originalManifest) writeFileSync(manifestPath, buildManifest)
try {
  buildWidget = spawnSync(msbuild, [
    resolve(widgetRoot, 'MochiPaw.GameBarWidget.csproj'),
    '/restore',
    '/t:Rebuild',
    '/p:Configuration=Release',
    '/p:Platform=x64',
    '/p:AppxPackage=true',
    ...packagingArguments,
    '/p:AppxPackageSigningEnabled=false',
    `/p:AppxPackageDir=${packageOutput}${sep}`,
  ], { cwd: root, stdio: 'inherit' })
} finally {
  if (buildManifest !== originalManifest) writeFileSync(manifestPath, originalManifest)
}

if (buildWidget.error) throw buildWidget.error
if (buildWidget.status !== 0) {
  throw new Error(`Game Bar widget package build failed with exit code ${buildWidget.status}`)
}

const packagePattern = storeMode ? /\.(?:msixupload|appxupload)$/i : /\.(?:appx|msix)$/i
const packageFiles = readdirSync(packageOutput, { recursive: true })
  .map(file => resolve(packageOutput, String(file)))
  .filter(file => packagePattern.test(file) && statSync(file, { throwIfNoEntry: false })?.isFile())
if (packageFiles.length === 0) {
  throw new Error(`MSBuild succeeded but no ${storeMode ? '.msixupload/.appxupload' : '.appx/.msix'} package was found in ${packageOutput}.`)
}

console.log(`Packaged Game Bar web assets to ${webRoot}`)
console.log(`Included preset models: ${readdirSync(packagedModels).join(', ')}`)
console.log(`Included license notices in ${legalRoot}`)
console.log(`Published packaged full-trust bridge to ${bridgeOutput}`)
console.log(`Built Game Bar ${storeMode ? 'Microsoft Store upload' : 'sideload'} package(s): ${packageFiles.join(', ')}`)
