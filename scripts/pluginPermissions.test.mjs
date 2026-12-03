// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// eslint-disable-next-line test/no-import-node-test -- Vitest is not installed; this test runs through tsx's Node test runner.
import test from 'node:test'

// A command missing from a plugin's default permissions is rejected at
// runtime with "not allowed by ACL", which no build step reports.
for (const plugin of ['admin-status', 'window']) {
  test(`every ${plugin} plugin command is granted by its default permissions`, () => {
    const root = new URL(`../src-tauri/src/plugins/${plugin}/`, import.meta.url)
    const build = readFileSync(new URL('build.rs', root), 'utf8')
    const defaults = readFileSync(new URL('permissions/default.toml', root), 'utf8')
    const commands = [...build.match(/const COMMANDS: &\[&str\] = &\[([^\]]*)\]/)[1].matchAll(/"([a-z_]+)"/g)].map(match => match[1])
    const granted = new Set([...defaults.match(/^permissions = \[([^\]]*)\]/m)[1].matchAll(/"([a-z-]+)"/g)].map(match => match[1]))

    assert.ok(commands.length > 0)
    for (const command of commands) {
      assert.ok(granted.has(`allow-${command.replaceAll('_', '-')}`), `${command} is not in permissions/default.toml`)
    }
  })
}
