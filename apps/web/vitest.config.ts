import { configDefaults, defineConfig } from "vitest/config";

// Node 25 and later give the global scope a localStorage of their own, which hides the
// one jsdom provides. Earlier versions do not know the flag that turns it off.
const NODE_MAJOR = Number(process.versions.node.split(".")[0]);

export default defineConfig({
  resolve: {
    // the app's `@/` alias, from tsconfig.json, as in vite.config.ts
    tsconfigPaths: true,
  },
  test: {
    ...configDefaults,
    globals: true,
    environment: "jsdom",
    setupFiles: "./vitest.setup.ts",
    execArgv: NODE_MAJOR >= 25 ? ["--no-experimental-webstorage"] : [],
  },
});
