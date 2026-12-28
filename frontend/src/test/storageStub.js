// A Map-backed localStorage for the plain-node test environment (no jsdom).
// Returns the backing Map so a test can inspect or seed it directly.
export function installStorageStub() {
  const store = new Map()
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    key: (i) => [...store.keys()][i] ?? null,
    get length() { return store.size },
  }
  // Object.keys(localStorage) lists the stored keys, as it does in a browser.
  globalThis.localStorage = new Proxy(storage, {
    ownKeys: () => [...store.keys()],
    getOwnPropertyDescriptor: (_, k) =>
      store.has(k) ? { value: store.get(k), writable: true, enumerable: true, configurable: true } : undefined,
  })
  return store
}
