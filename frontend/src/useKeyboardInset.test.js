import { afterEach, describe, expect, it, vi } from 'vitest'
import { revealFocusedField } from './useKeyboardInset'

// The numbers of the 2026-12-23 simulator failure: a 956 px page that could not
// scroll, a keyboard leaving 543 px visible, and a field near the bottom.
function setUp({ visibleHeight = 543, field = { top: 800, bottom: 840 } } = {}) {
  const room = new Map()
  const el = { tagName: 'TEXTAREA', getBoundingClientRect: () => field }
  const scroller = {
    contains: (node) => node === el,
    getBoundingClientRect: () => ({ top: 100, bottom: 956 }),
    scrollBy: vi.fn(),
    style: {
      setProperty: (name, value) => room.set(name, value),
      removeProperty: (name) => room.delete(name),
    },
  }
  const doc = { getElementById: () => scroller, activeElement: el }
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', {
    innerHeight: 956,
    visualViewport: { height: visibleHeight, offsetTop: 0 },
    matchMedia: () => ({ matches: true }),
  })
  return { doc, scroller, room: () => room.get('--keyboard-room') }
}

describe('revealFocusedField', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('makes room under the page and scrolls a covered field above the keyboard', () => {
    const { scroller, room } = setUp()
    revealFocusedField()
    expect(room()).toBe('437px')
    expect(scroller.scrollBy).toHaveBeenCalledWith({ top: 321, behavior: 'auto' })
  })

  it('takes the room away once focus has left the page\'s fields', () => {
    const { doc, room } = setUp()
    revealFocusedField()
    doc.activeElement = { tagName: 'BODY' }
    revealFocusedField()
    expect(room()).toBeUndefined()
  })

  // The real phone on 2026-09-15: the webview shrank itself above the keyboard.
  it('adds nothing when the keyboard covers none of the scroller', () => {
    const { room } = setUp({ visibleHeight: 956, field: { top: 300, bottom: 340 } })
    revealFocusedField()
    expect(room()).toBeUndefined()
  })
})
