import tsconfigPaths from 'vite-tsconfig-paths'
import { configDefaults, defineConfig, type UserConfig } from 'vitest/config'

const config = defineConfig({
  // the app's `@lib/…`, `@consts/…` aliases, as in vite.config.ts
  plugins: [tsconfigPaths()],
  test: {
    ...configDefaults,
    globals: true,
    environment: 'jsdom',
    setupFiles: './vitest.setup.ts',
  },
}) as UserConfig

export default config
