import { vi } from 'vitest'

// A stand-in for api/client where every call stays pending forever, for tests that
// only render. `then` and symbols return undefined so the module doesn't look
// thenable to the importer. vi.mock is hoisted above imports, so load this inside
// its factory:
//   vi.mock('../api/client', async () => (await import('../test/pendingApi')).pendingApi())
export function pendingApi() {
  return new Proxy({}, {
    get: (_, key) => (key === 'then' || typeof key === 'symbol' ? undefined : vi.fn(() => new Promise(() => {}))),
    has: () => true,
  })
}
