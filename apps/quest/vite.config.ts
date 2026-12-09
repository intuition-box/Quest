import { vitePlugin as remix } from '@remix-run/dev'
import { installGlobals } from '@remix-run/node'
import autoprefixer from 'autoprefixer'
import mdx from 'fumadocs-mdx/vite'
import { flatRoutes } from 'remix-flat-routes'
import tailwindcss from 'tailwindcss'
import { defineConfig, type Plugin } from 'vite'
import envOnly from 'vite-env-only'
import tsconfigPaths from 'vite-tsconfig-paths'

import { themePreset } from '../../packages/1ui/src/styles'
import { brand } from './brand.tailwind'
import * as docsConfig from './source.config'

installGlobals()

/**
 * Fumadocs' MDX plugin, made to run on Vite 5: its transform reads
 * `this.environment.mode`, which only exists from Vite 6. The mode is given
 * from the resolved config instead. To be dropped when the app moves to Vite 6.
 */
async function docsMdx(): Promise<Plugin> {
  // Fumadocs' own Vite settings are left out: they keep its packages out of the pre-bundle, which loads a second React
  // the index of the files is written by hand (app/lib/docs/collections.ts): the generated one needs Vite 6
  const plugin = await mdx(docsConfig, { generateIndexFile: false, updateViteConfig: false })
  const transform = plugin.transform as (this: unknown, ...args: unknown[]) => unknown
  let mode: 'dev' | 'build' = 'build'
  return {
    ...plugin,
    configResolved(config) {
      mode = config.command === 'serve' ? 'dev' : 'build'
    },
    transform(this: object, ...args: unknown[]) {
      const context = new Proxy(this, {
        get(target, key) {
          if (key === 'environment') return { mode }
          const value = Reflect.get(target, key)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
      return transform.apply(context, args)
    },
  } as Plugin
}

export default defineConfig(async () => ({
  css: {
    postcss: {
      plugins: [tailwindcss(brand(themePreset)), autoprefixer],
    },
  },
  plugins: [
    // the documentation's MDX (content/docs), compiled by Fumadocs and indexed in .source
    await docsMdx(),
    envOnly(),
    remix({
      ignoredRouteFiles: ['**/.*'],
      routes: async (defineRoutes) => {
        return flatRoutes('routes', defineRoutes, {
          ignoredRouteFiles: [
            '.*',
            '**/*.css',
            '**/*.test.{js,jsx,ts,tsx}',
            '**/__*.*',
          ],
        })
      },
    }),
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
}))
