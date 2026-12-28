import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cacheWriter, clearAllCache, peekCache, staleWhileRevalidate } from './swrCache'
import { installStorageStub } from './test/storageStub'

describe('peekCache', () => {
  beforeEach(() => { installStorageStub() })
  afterEach(() => { vi.unstubAllGlobals() })

  it('is null for a key that was never cached', () => {
    expect(peekCache('nope')).toBeNull()
  })

  it('returns the data staleWhileRevalidate last stored, synchronously', async () => {
    await staleWhileRevalidate('k', () => Promise.resolve({ a: 1 }), () => {})
    expect(peekCache('k')).toEqual({ a: 1 })
  })

  it('is null when storage is unavailable rather than throwing', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('denied') } })
    expect(peekCache('k')).toBeNull()
  })

  it('treats a cached null (a 204) as empty, same as nothing cached', async () => {
    await staleWhileRevalidate('k', () => Promise.resolve(null), () => {})
    expect(peekCache('k')).toBeNull()
  })
})

describe('staleWhileRevalidate', () => {
  beforeEach(() => { installStorageStub() })
  afterEach(() => { vi.unstubAllGlobals() })

  it('hands back the cached value first, then the fresh one', async () => {
    await staleWhileRevalidate('k', () => Promise.resolve('old'), () => {})
    const seen = []
    await staleWhileRevalidate('k', () => Promise.resolve('new'), (d) => seen.push(d))
    expect(seen).toEqual(['old', 'new'])
  })

  it('keeps the cached value when the background fetch fails', async () => {
    await staleWhileRevalidate('k', () => Promise.resolve('old'), () => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const seen = []
    await staleWhileRevalidate('k', () => Promise.reject(new Error('offline')), (d) => seen.push(d))
    expect(seen).toEqual(['old'])
    warn.mockRestore()
  })
})

describe('clearAllCache', () => {
  it('is safe to call when storage is unavailable', () => {
    vi.stubGlobal('localStorage', undefined)
    expect(() => clearAllCache()).not.toThrow()
    vi.unstubAllGlobals()
  })

  it('drops the cached replies and leaves every other key', async () => {
    const store = installStorageStub()
    store.set('callahan_active_workout', '{}')
    await staleWhileRevalidate('a', () => Promise.resolve(1), () => {})
    await staleWhileRevalidate('b', () => Promise.resolve(2), () => {})
    expect(store.size).toBe(3)
    clearAllCache()
    expect([...store.keys()]).toEqual(['callahan_active_workout'])
  })

  // Logging out clears the cache while requests may still be loading.
  it('keeps a reply that was already on its way from being stored afterwards', async () => {
    const store = installStorageStub()
    let reply
    const pending = staleWhileRevalidate('k', () => new Promise((r) => { reply = r }), () => {})
    const write = cacheWriter('k')
    clearAllCache()
    reply('private')
    await pending
    write('private')
    expect(store.size).toBe(0)

    // The next session caches as usual.
    await staleWhileRevalidate('k', () => Promise.resolve('next'), () => {})
    expect(peekCache('k')).toBe('next')
    vi.unstubAllGlobals()
  })
})
