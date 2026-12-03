// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
// eslint-disable-next-line test/no-import-node-test -- Vitest is not installed; this test runs through tsx's Node test runner.
import { describe, it } from 'node:test'

import { readStoreIdentity } from './gameBarStoreManifest.mjs'
import { desktopManifest, explicitMsixVersion, findMakeAppx, MSIX_LOGOS, msixVersion } from './msixPackage.mjs'

const template = readFileSync(new URL('../src-tauri/packaging/windows/msix/AppxManifest.xml', import.meta.url), 'utf8')
const autostart = readFileSync(new URL('../src-tauri/src/autostart.rs', import.meta.url), 'utf8')

describe('msixVersion', () => {
  it('appends the zero revision Partner Center requires', () => {
    assert.equal(msixVersion('1.2.3'), '1.2.3.0')
    assert.equal(msixVersion('65535.0.10'), '65535.0.10.0')
  })

  it('rejects pre-release and out-of-range versions', () => {
    assert.throws(() => msixVersion('1.2.3-1'), /Pass --version/)
    assert.throws(() => msixVersion('1.2'), /release versions/)
    assert.throws(() => msixVersion('1.65536.0'), /at most 65535/)
  })

  it('accepts only explicit four-part versions ending in .0', () => {
    assert.equal(explicitMsixVersion('1.2.3.0'), '1.2.3.0')
    for (const value of [undefined, '1.2.3', '1.2.3.1', '1.2.70000.0']) {
      assert.throws(() => explicitMsixVersion(value), /--version/)
    }
  })
})

describe('desktopManifest', () => {
  it('sets the version and keeps the template identity without Partner Center values', () => {
    const result = desktopManifest(template, { version: '1.2.3.0', identity: undefined })
    assert.match(result, /<Identity\s+Name="CatStack\.MochiPaw"\s+Publisher="CN=CatStack"\s+Version="1\.2\.3\.0"/)
  })

  it('applies a MOCHIPAW_STORE_* identity without touching the Game Bar variables', () => {
    const env = {
      MOCHIPAW_STORE_IDENTITY_NAME: '12345CatStack.MochiPaw',
      MOCHIPAW_STORE_PUBLISHER: 'CN=8A1B2C3D-0000-4000-8000-1234567890AB',
      MOCHIPAW_STORE_PUBLISHER_DISPLAY_NAME: 'CatStack',
      GAMEBAR_STORE_IDENTITY_NAME: 'Wrong.Product',
    }
    const identity = readStoreIdentity(env, 'MOCHIPAW_STORE')
    const result = desktopManifest(template, { version: '1.2.3.0', identity })
    assert.match(result, /Name="12345CatStack\.MochiPaw"\s+Publisher="CN=8A1B2C3D-0000-4000-8000-1234567890AB"\s+Version="1\.2\.3\.0"/)
    assert.doesNotMatch(result, /Wrong\.Product/)
  })

  it('rejects a template without an Identity version', () => {
    assert.throws(() => desktopManifest('<Package />', { version: '1.0.0.0' }), /Identity> Version/)
  })
})

describe('MSIX manifest template', () => {
  it('runs the app as a full-trust desktop executable', () => {
    assert.match(template, /<Application\s[^>]*Executable="MochiPaw\.exe"[^>]*EntryPoint="Windows\.FullTrustApplication"/)
    assert.match(template, /<rescap:Capability Name="runFullTrust" \/>/)
  })

  it('declares the startup task that autostart.rs controls', () => {
    const taskId = autostart.match(/const TASK_ID: &str = "([^"]+)"/)?.[1]
    assert.ok(taskId)
    assert.match(template, new RegExp(`<desktop:StartupTask TaskId="${taskId}"`))
  })

  it('references only logos that exist in src-tauri/icons', () => {
    const referenced = [...template.matchAll(/Images\\([\w.]+\.png)/g)].map(match => match[1])
    assert.deepEqual([...new Set(referenced)].sort(), [...MSIX_LOGOS].sort())
    for (const logo of MSIX_LOGOS) {
      assert.ok(statSync(new URL(`../src-tauri/icons/${logo}`, import.meta.url)).isFile(), logo)
    }
  })
})

describe('findMakeAppx', () => {
  it('prefers MAKEAPPX_EXE and otherwise picks the newest SDK', () => {
    assert.equal(findMakeAppx({ MAKEAPPX_EXE: 'C:/sdk/makeappx.exe' }, () => true), 'C:/sdk/makeappx.exe')
    assert.throws(() => findMakeAppx({ MAKEAPPX_EXE: 'C:/missing.exe' }, () => false), /does not exist/)
  })
})
