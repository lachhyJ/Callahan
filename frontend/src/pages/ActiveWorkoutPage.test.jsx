import { describe, expect, it, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { installStorageStub } from '../test/storageStub'

// Mounting smoke test. Twice in one week ActiveWorkoutPage threw on first render
// (a ref assigned before its `const` declaration, a TDZ error) and neither lint nor
// the unit tests noticed, because nothing rendered the page. oxlint has no
// no-use-before-define rule, so this is the guard: a server render runs every
// render-body statement and state initialiser, which is where that class of bug lives.
// Effects don't run under renderToString, so it says nothing about data flow.

vi.mock('../api/client', async () => (await import('../test/pendingApi')).pendingApi())

installStorageStub()

describe('ActiveWorkoutPage', () => {
  it('renders without throwing on first mount', async () => {
    const { default: ActiveWorkoutPage } = await import('./ActiveWorkoutPage')
    for (const path of ['/workout/custom', '/workout/1']) {
      const html = renderToString(
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/workout/custom" element={<ActiveWorkoutPage />} />
            <Route path="/workout/:templateId" element={<ActiveWorkoutPage />} />
          </Routes>
        </MemoryRouter>,
      )
      expect(html.length).toBeGreaterThan(0)
    }
  })
})
