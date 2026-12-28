import { Component } from 'react'

// Without this, one page that throws blanks the whole app until it is force-quit.
// Reloading is safe mid-workout: the workout and its rest are saved on the device.
export default class ErrorBoundary extends Component {
  state = { failed: false, path: this.props.path }

  // Moving to another page clears it.
  static getDerivedStateFromProps({ path }, state) {
    return path === state.path ? null : { failed: false, path }
  }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error, info) {
    console.error('Page crashed', error, info.componentStack)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <main className="page">
        <h1>Something went wrong</h1>
        <p>This page stopped working. A workout in progress is saved on this device.</p>
        <button type="button" onClick={() => window.location.reload()}>Reload</button>
      </main>
    )
  }
}
