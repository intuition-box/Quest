import type { Config } from 'tailwindcss'
import defaultTheme from 'tailwindcss/defaultTheme'

/**
 * intuition.box brand on top of the shared 1ui preset (colors and font from
 * intuition.box/src/app/global.css). The 1ui CSS variables themselves are
 * overridden in src/globals.css.
 */
export function brand(preset: Config): Config {
  return {
    presets: [preset],
    // Only scan our sources: the preset's './**/*.tsx' also matched node_modules.
    content: [
      './src/**/*.{ts,tsx}',
      '../../packages/ui/src/**/*.{ts,tsx}',
      '../../packages/1ui/src/**/*.{ts,tsx}',
      '../../packages/buildproof_ui/src/**/*.{ts,tsx}',
    ],
    theme: {
      extend: {
        fontFamily: {
          sans: ['"Google Sans Flex"', ...defaultTheme.fontFamily.sans],
        },
        colors: {
          ib: {
            brand: 'rgb(141 241 201 / <alpha-value>)',
            'brand-dark': 'rgb(16 29 24 / <alpha-value>)',
            text: 'rgb(255 255 255 / 0.6)',
            white: 'rgb(246 246 246 / <alpha-value>)',
            black: 'rgb(11 16 19 / <alpha-value>)',
            gray: 'rgb(69 69 69 / <alpha-value>)',
            card: 'rgb(18 18 18 / <alpha-value>)',
            red: 'rgb(251 51 114 / <alpha-value>)',
            orange: 'rgb(252 120 64 / <alpha-value>)',
            yellow: 'rgb(254 244 44 / <alpha-value>)',
            teal: 'rgb(104 219 241 / <alpha-value>)',
            purple: 'rgb(159 159 254 / <alpha-value>)',
            lilac: 'rgb(209 174 241 / <alpha-value>)',
          },
        },
      },
    },
  }
}
