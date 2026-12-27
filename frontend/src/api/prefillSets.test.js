import { afterEach, describe, expect, it, vi } from 'vitest'
import { getPrefillSets } from './client'

// The backend ignores a query name it does not know, so a wrong one would
// quietly go back to prefilling from the latest session of any kind.
describe('getPrefillSets', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    [12, 'preferTemplateId=12'],
    [null, 'preferCustom=true'],
  ])('asks for the kind of session being logged (template %s)', async (templateId, query) => {
    const page = { entries: [{ sets: [{ setOrder: 0, reps: 8 }] }], totalSessions: 1 }
    const fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => page, text: async () => JSON.stringify(page) }))
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: () => {} })
    vi.stubGlobal('fetch', fetch)
    expect(await getPrefillSets(7, templateId)).toEqual(page.entries[0].sets)
    expect(fetch.mock.calls[0][0]).toMatch(new RegExp(`/api/exercises/7/history\\?limit=1&offset=0&${query}$`))
  })
})
