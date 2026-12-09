// The old kits' theme, which src/globals.css loads with @config until step 6
// of the foundation plan deletes the kits. Left untyped: the kits' plugin is
// built on Tailwind 3's types.
import { themePlugin } from "@0xintuition/buildproof_ui/src/styles/theme-plugin";
import animate from "tailwindcss-animate";

export default {
  darkMode: "class",
  plugins: [themePlugin, animate],
};
