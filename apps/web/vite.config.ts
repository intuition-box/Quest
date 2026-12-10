import { reactRouter } from "@react-router/dev/vite";

import tailwindcss from "@tailwindcss/vite";
import { fumadocsMdx } from "fumadocs-mdx/vite";
import { defineConfig } from "vite";

export default defineConfig({
  // fumadocsMdx compiles the documentation's MDX (content/docs)
  plugins: [fumadocsMdx(), tailwindcss(), reactRouter()],
  // the app's `@/` alias, from tsconfig.json
  resolve: { tsconfigPaths: true },
  server: {
    port: 8080,
  },
  build: {
    sourcemap: true,
    cssMinify: process.env.NODE_ENV === "production",
    assetsInlineLimit: (source: string) => {
      if (source.endsWith("sprite.svg")) {
        return false;
      }
    },
  },
  ssr: {
    noExternal: ["@rainbow-me/rainbowkit", "mini-svg-data-uri"],
  },
});
