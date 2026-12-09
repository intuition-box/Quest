/**
 * Takes the rules of a stylesheet out of their cascade layers.
 *
 * Fumadocs UI's stylesheet is compiled with Tailwind 4, which puts everything
 * in `@layer`. The app's own CSS (Tailwind 3) is not layered, and an unlayered
 * rule beats a layered one whatever their order: the app's reset would undo
 * Fumadocs' headings, borders and buttons. Unlayered, Fumadocs' rules keep
 * their order and, linked after the app's, win at equal specificity.
 */
export function unlayer(css: string): string {
  let out = ''
  let i = 0
  while (i < css.length) {
    const at = css.indexOf('@layer', i)
    if (at === -1) return out + css.slice(i)
    out += css.slice(i, at)
    const open = css.indexOf('{', at)
    const end = css.indexOf(';', at)
    // `@layer a, b;` only declares an order
    if (end !== -1 && (open === -1 || end < open)) {
      i = end + 1
      continue
    }
    if (open === -1) return out + css.slice(at)
    // the block's own closing brace
    let depth = 1
    let j = open + 1
    for (; j < css.length && depth > 0; j++) {
      if (css[j] === '{') depth++
      else if (css[j] === '}') depth--
    }
    // layers can be nested
    out += unlayer(css.slice(open + 1, j - 1))
    i = j
  }
  return out
}
