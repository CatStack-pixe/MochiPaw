// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

// Prepares an MSIX manifest for a Microsoft Store upload build: checks the
// version format Partner Center accepts and swaps in the reserved identity.
// Used for the Game Bar widget (GAMEBAR_STORE_*) and the desktop app
// (MOCHIPAW_STORE_*), which are separate Partner Center products.

function storeEnvironmentNames(prefix) {
  return {
    name: `${prefix}_IDENTITY_NAME`,
    publisher: `${prefix}_PUBLISHER`,
    publisherDisplayName: `${prefix}_PUBLISHER_DISPLAY_NAME`,
    displayName: `${prefix}_DISPLAY_NAME`,
  }
}

export function xmlEscape(value) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    '\'': '&apos;',
  })[character])
}

/**
 * Reads the Partner Center identity from environment variables.
 * Returns undefined when none of the identity variables are set, so CI can
 * still exercise the Store build before a product has been reserved.
 */
export function readStoreIdentity(env, prefix = 'GAMEBAR_STORE') {
  const STORE_ENV = storeEnvironmentNames(prefix)
  const value = key => env[STORE_ENV[key]]?.trim() ?? ''
  const identity = {
    name: value('name'),
    publisher: value('publisher'),
    publisherDisplayName: value('publisherDisplayName'),
  }
  const displayName = value('displayName') || undefined

  const provided = Object.values(identity).filter(Boolean).length
  if (provided === 0) return displayName ? { displayName } : undefined
  if (provided !== 3) {
    throw new Error(
      `Set all of ${STORE_ENV.name}, ${STORE_ENV.publisher} and ${STORE_ENV.publisherDisplayName}, or none of them.`,
    )
  }
  if (!/^[A-Z0-9.-]{3,50}$/i.test(identity.name)) {
    throw new Error(`${STORE_ENV.name} is not a valid package name: ${identity.name}`)
  }
  if (!/^CN=\S/.test(identity.publisher)) {
    throw new Error(`${STORE_ENV.publisher} must be the Partner Center publisher and start with CN=: ${identity.publisher}`)
  }
  return { ...identity, displayName }
}

function replaceOnce(text, pattern, replacer, description) {
  if (!pattern.test(text)) throw new Error(`Package.appxmanifest is missing ${description}.`)
  return text.replace(pattern, replacer)
}

/**
 * Returns the manifest text to build a Store upload with. Throws when the
 * manifest version cannot be submitted (the revision field must be 0).
 */
export function storeManifest(manifest, identity) {
  const identityElement = manifest.match(/<Identity\b[^>]*>/)?.[0]
  if (!identityElement) throw new Error('Package.appxmanifest is missing the <Identity> element.')
  const version = identityElement.match(/\sVersion="([^"]*)"/)?.[1]
  if (!version || !/^\d+\.\d+\.\d+\.0$/.test(version)) {
    throw new Error(`Microsoft Store packages need a version ending in .0, but Package.appxmanifest has "${version}".`)
  }

  let next = manifest
  if (identity?.name) {
    const nextIdentity = identityElement
      .replace(/(\sName=")[^"]*(")/, (_, start, end) => `${start}${xmlEscape(identity.name)}${end}`)
      .replace(/(\sPublisher=")[^"]*(")/, (_, start, end) => `${start}${xmlEscape(identity.publisher)}${end}`)
    next = next.replace(identityElement, () => nextIdentity)
    next = replaceOnce(
      next,
      /(<PublisherDisplayName>)[^<]*(<\/PublisherDisplayName>)/,
      (_, start, end) => `${start}${xmlEscape(identity.publisherDisplayName)}${end}`,
      '<PublisherDisplayName>',
    )
  }
  if (identity?.displayName) {
    // Partner Center requires the package display name to match a reserved product name.
    next = replaceOnce(
      next,
      /(<DisplayName>)[^<]*(<\/DisplayName>)/,
      (_, start, end) => `${start}${xmlEscape(identity.displayName)}${end}`,
      '<DisplayName>',
    )
    next = replaceOnce(
      next,
      /(<uap:VisualElements\b[^>]*?\sDisplayName=")[^"]*(")/,
      (_, start, end) => `${start}${xmlEscape(identity.displayName)}${end}`,
      'the uap:VisualElements DisplayName',
    )
  }
  return next
}
