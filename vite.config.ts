// SPDX-FileCopyrightText: 2025 ayangweb
// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: MIT AND PolyForm-Noncommercial-1.0.0

import vue from '@vitejs/plugin-vue'
import { resolve } from 'node:path'
import { env } from 'node:process'
import UnoCSS from 'unocss/vite'
import { defineConfig } from 'vite'
import vitePluginDayjs from 'vite-plugin-dayjs'

const host = env.TAURI_DEV_HOST

// https://vitejs.dev/config/
export default defineConfig(async () => ({
  // Keep asset URLs absolute. Tauri windows open `index.html/#/...`, against
  // which `./assets/...` would resolve to `index.html/assets/...` and fail.
  // The Game Bar widget serves this build from the root of its virtual host.
  base: '/',
  plugins: [vue(), UnoCSS(), vitePluginDayjs()],
  build: {
    rollupOptions: {
      input: {
        'main': resolve(__dirname, 'index.html'),
        'gamebar/index': resolve(__dirname, 'src/gamebar/index.html'),
      },
    },
  },
  resolve: {
    alias: {
      '@Framework': resolve(__dirname, 'src/vendor/easy-live2d/Framework'),
      '@': resolve(__dirname, 'src'),
    },
  },
  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell vite to ignore Rust sources and generated binaries.
      ignored: ['**/src-tauri/**', '**/target/**'],
    },
  },
}))
