import { describe, expect, it } from 'vitest'

import { unlayer } from './unlayer'

describe('unlayer', () => {
  it('keeps the rules and drops the layers around them, nested ones too', () => {
    const css = '@layer theme, base;a{color:red}@layer base{h1{font-size:2em}@layer inner{p{margin:0}}}@media (min-width:1px){@layer utilities{.x{y:z}}}b{c:d}'
    expect(unlayer(css)).toBe('a{color:red}h1{font-size:2em}p{margin:0}@media (min-width:1px){.x{y:z}}b{c:d}')
  })

  it('leaves a stylesheet without layers as it is', () => {
    expect(unlayer('a{b:c}@media print{d{e:f}}')).toBe('a{b:c}@media print{d{e:f}}')
  })
})
