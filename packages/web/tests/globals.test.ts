import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// The theme follows prefers-color-scheme (see the dark palette below in
// globals.css), so the root element must declare the supported colour
// schemes. Without it, UA system colours (CanvasText for native <dialog>,
// form controls, scrollbars) stay at their light-scheme values — black
// text on the dark background (#45). jsdom cannot compute the cascade, so
// this guards the declaration itself; the computed colours were verified
// in a real browser.
describe('globals.css colour scheme (#45)', () => {
  it('declares color-scheme: light dark on :root', () => {
    // Vitest runs with the package dir as cwd; import.meta.url is an http
    // URL under jsdom, so resolve from cwd instead of the module URL.
    const css = readFileSync(resolve(process.cwd(), 'src/styles/globals.css'), 'utf8')
    const rootBlock = css.match(/:root\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(rootBlock).toMatch(/color-scheme:\s*light dark/)
  })
})
