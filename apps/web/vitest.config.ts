import tsconfigPaths from 'vite-tsconfig-paths'
import { configDefaults, defineConfig, type UserConfig } from 'vitest/config'

// Node 25 and later give the global scope a localStorage of their own, which hides the
// one jsdom provides. Earlier versions do not know the flag that turns it off.
const NODE_MAJOR = Number(process.versions.node.split('.')[0])

const config = defineConfig({
  // the app's `@/` alias, as in vite.config.ts
  plugins: [tsconfigPaths()],
  // The old kits import react-router from outside the app; React Router's
  // Vite plugin dedupes it for the build, and this does the same in tests.
  resolve: { dedupe: ['react-router'] },
  test: {
    ...configDefaults,
    globals: true,
    environment: 'jsdom',
    setupFiles: './vitest.setup.ts',
    poolOptions: {
      forks: {
        execArgv: NODE_MAJOR >= 25 ? ['--no-experimental-webstorage'] : [],
      },
    },
  },
}) as UserConfig

export default config
