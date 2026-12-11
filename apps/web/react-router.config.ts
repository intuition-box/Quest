import type { Config } from "@react-router/dev/config";

export default {
  appDirectory: "src",
  ssr: true,
  future: {
    // Vite scans every route module when the dev server starts and bundles
    // all their packages then, instead of finding one on a page's first visit
    // and reloading the page under it
    unstable_optimizeDeps: true,
  },
} satisfies Config;
