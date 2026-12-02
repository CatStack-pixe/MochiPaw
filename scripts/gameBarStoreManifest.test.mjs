// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// eslint-disable-next-line test/no-import-node-test -- Vitest is not installed; this test runs through tsx's Node test runner.
import { describe, it } from 'node:test'

import { readStoreIdentity, storeManifest, xmlEscape } from './gameBarStoreManifest.mjs'

const manifest = readFileSync(new URL('../windows/gamebar-widget/Package.appxmanifest', import.meta.url), 'utf8')

const partnerCenterEnv = {
  GAMEBAR_STORE_IDENTITY_NAME: '12345CatStack.MochiPaw',
  GAMEBAR_STORE_PUBLISHER: 'CN=8A1B2C3D-0000-4000-8000-1234567890AB',
  GAMEBAR_STORE_PUBLISHER_DISPLAY_NAME: 'CatStack',
}

describe('readStoreIdentity', () => {
  it('returns undefined when no identity is configured', () => {
    assert.equal(readStoreIdentity({}), undefined)
    assert.equal(readStoreIdentity({ GAMEBAR_STORE_IDENTITY_NAME: '  ' }), undefined)
  })

  it('reads and trims a complete Partner Center identity', () => {
    const identity = readStoreIdentity({
      ...partnerCenterEnv,
      GAMEBAR_STORE_IDENTITY_NAME: ` ${partnerCenterEnv.GAMEBAR_STORE_IDENTITY_NAME} `,
    })
    assert.deepEqual(identity, {
      name: '12345CatStack.MochiPaw',
      publisher: 'CN=8A1B2C3D-0000-4000-8000-1234567890AB',
      publisherDisplayName: 'CatStack',
      displayName: undefined,
    })
  })

  it('rejects a partial identity', () => {
    assert.throws(
      () => readStoreIdentity({ GAMEBAR_STORE_IDENTITY_NAME: '12345CatStack.MochiPaw' }),
      /Set all of GAMEBAR_STORE_IDENTITY_NAME/,
    )
  })

  it('rejects an invalid package name or publisher', () => {
    assert.throws(
      () => readStoreIdentity({ ...partnerCenterEnv, GAMEBAR_STORE_IDENTITY_NAME: 'Mochi Paw' }),
      /not a valid package name/,
    )
    assert.throws(
      () => readStoreIdentity({ ...partnerCenterEnv, GAMEBAR_STORE_PUBLISHER: 'CatStack' }),
      /start with CN=/,
    )
  })

  it('accepts a display name on its own', () => {
    assert.deepEqual(readStoreIdentity({ GAMEBAR_STORE_DISPLAY_NAME: 'MochiPaw' }), { displayName: 'MochiPaw' })
  })
})

describe('storeManifest', () => {
  it('leaves the manifest unchanged without an identity', () => {
    assert.equal(storeManifest(manifest, undefined), manifest)
  })

  it('applies the Partner Center identity', () => {
    const result = storeManifest(manifest, readStoreIdentity(partnerCenterEnv))

    assert.match(result, /<Identity\s+Name="12345CatStack\.MochiPaw"\s+Publisher="CN=8A1B2C3D-0000-4000-8000-1234567890AB"\s+Version="1\.0\.0\.0"/)
    assert.match(result, /<PublisherDisplayName>CatStack<\/PublisherDisplayName>/)
    assert.doesNotMatch(result, /Publisher="CN=CatStack"/)
    // Other Name attributes, such as the target device family, must not change.
    assert.match(result, /<TargetDeviceFamily Name="Windows\.Universal"/)
    assert.equal(result.split(/\r?\n/).length, manifest.split(/\r?\n/).length)
  })

  it('applies a reserved display name to the package and tile', () => {
    const result = storeManifest(manifest, { displayName: 'MochiPaw & Friends' })

    assert.match(result, /<DisplayName>MochiPaw &amp; Friends<\/DisplayName>/)
    assert.match(result, /<uap:VisualElements\s+DisplayName="MochiPaw &amp; Friends"/)
    assert.doesNotMatch(result, /MochiPaw Game Bar Overlay/)
  })

  it('rejects versions Partner Center does not accept', () => {
    const revised = manifest.replace('Version="1.0.0.0"', 'Version="1.0.0.3"')
    assert.throws(() => storeManifest(revised, undefined), /version ending in \.0/)
    assert.throws(() => storeManifest('<Package />', undefined), /missing the <Identity> element/)
  })
})

describe('xmlEscape', () => {
  it('escapes XML special characters', () => {
    assert.equal(xmlEscape(`a&b<c>"d"'e'`), 'a&amp;b&lt;c&gt;&quot;d&quot;&apos;e&apos;')
  })
})
