import { Capacitor, registerPlugin } from '@capacitor/core'

// Picking the Garmin watch that may mark sets done (native shell only). The
// link itself is all native — see WatchLink.swift.
const WatchLink = registerPlugin('WatchLink')
const isNative = Capacitor.isNativePlatform()

// The picked watch's name, '' when none is picked, or null where there is no
// watch link at all: the web, or a native build from before it.
export function getWatchName() {
  if (!isNative) return Promise.resolve(null)
  return WatchLink.status().then((s) => s.watch ?? '').catch(() => null)
}

// 'live', 'closed' or 'off' (see WatchLink.swift); null with no watch picked, on
// the web, or on a native build from before it.
export function getWatchState() {
  if (!isNative) return Promise.resolve(null)
  return WatchLink.status().then((s) => s.state ?? null).catch(() => null)
}

// Opens Garmin Connect, which hands the chosen watch back to the app.
export function connectWatch() {
  WatchLink.connect().catch(() => {})
}

// Garmin Connect's answer reaches native after the app is already back on
// screen, so reading the name on return is too early. Returns an unsubscribe.
export function onWatchPicked(callback) {
  if (!isNative) return () => {}
  const handle = WatchLink.addListener('picked', callback)
  return () => handle.then((h) => h.remove()).catch(() => {})
}
