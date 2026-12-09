import { reactRouter } from '@react-router/dev/vite'
import autoprefixer from 'autoprefixer'
import tailwindcss from 'tailwindcss'
import { defineConfig } from 'vite'
import envOnly from 'vite-env-only'
import tsconfigPaths from 'vite-tsconfig-paths'

import { themePreset } from '../../packages/1ui/src/styles'
import { brand } from './brand.tailwind'

export default defineConfig({
  css: {
    postcss: {
      plugins: [tailwindcss(brand(themePreset)), autoprefixer],
    },
  },
  plugins: [
    envOnly(),
    reactRouter(),
    tsconfigPaths(),
  ],
  server: {
    port: 8080,
  },
  build: {
    target: 'ES2022',
    sourcemap: true,
    cssMinify: process.env.NODE_ENV === 'production',
    assetsInlineLimit: (source: string) => {
      if (source.endsWith('sprite.svg')) {
        return false
      }
    },
  },
  ssr: {
    noExternal: [
      '@rainbow-me/rainbowkit',
      'mini-svg-data-uri',
    ],
  },
})
