// `__BUILD_INFO__` is injected by vite.config.js at build time — see there for
// what it captures and why. `null` when git wasn't available to read from.
const buildInfo = typeof __BUILD_INFO__ === 'undefined' ? null : __BUILD_INFO__

// "a87f7c0" for main in the main checkout; otherwise "restaudio · rest@6d6dcc9+"
// style, so a worktree or branch build says what it is.
export function buildInfoLabel() {
  if (!buildInfo) return null
  const { worktree, branch, commit, dirty } = buildInfo
  const ref = `${branch === 'main' ? '' : `${branch}@`}${commit}${dirty ? '+' : ''}`
  return worktree === 'Callahan' ? ref : `${worktree} · ${ref}`
}

const latestWatchCommit = typeof __WATCH_COMMIT__ === 'undefined' ? null : __WATCH_COMMIT__

// "watch app: 3af0421 10 Dec" from the stamp the watch reported, saying so when
// the watch app's code has moved on since. Hashes are compared by prefix because
// git can abbreviate to different lengths on the Mac and the NAS.
export function watchBuildLabel(build, latest = latestWatchCommit) {
  if (!build) return null
  const installed = build.split(' ')[0].replace('+', '')
  const behind = latest && !latest.startsWith(installed) && !installed.startsWith(latest)
  return `watch app: ${build}${behind ? ' (update available)' : ''}`
}
