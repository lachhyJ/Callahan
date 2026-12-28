import { describe, expect, it, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { installStorageStub } from '../test/storageStub'

// Mounting smoke test for the open sheet. ActiveWorkoutPage's own smoke test never
// opens it, which is how ExercisePlanNote referencing a dropped `suffix` variable sat
// on main until found by hand. A server render runs every render-body statement, so
// that class of bug (undefined identifier, bad destructure) throws here.
// Effects don't run under renderToString: the sheet always renders as its initial
// 'barbell' type, so the barbell path is the one covered. It says nothing about
// data flow or the other equipment types.

// The server renderer rejects portals, and there's no jsdom here; pass children through.
vi.mock('react-dom', async (importOriginal) => ({
  ...(await importOriginal()),
  createPortal: (children) => children,
}))

vi.mock('../api/client', async () => (await import('../test/pendingApi')).pendingApi())

installStorageStub()
globalThis.document = { body: {}, addEventListener: () => {}, removeEventListener: () => {} }

async function render(props) {
  const { default: PlateCalcSheet } = await import('./PlateCalcSheet')
  const html = renderToString(
    <PlateCalcSheet exerciseId={7} exerciseName="Barbell Squat" targetWeightKg="100" onApplyWeight={() => {}} onClose={() => {}} {...props} />,
  )
  return html.replaceAll('<!-- -->', '') // React's markers between text pieces
}

describe('PlateCalcSheet', () => {
  it('shows no exercise or target when closed', async () => {
    const html = await render({ exerciseId: null, exerciseName: null, targetWeightKg: '' })
    expect(html).not.toContain('Target weight')
  })

  it('works out the plates for a bare target', async () => {
    const html = await render({})
    expect(html).toContain('Target weight: 100kg')
    expect(html).toContain('40kg per side') // 20 kg bar
    expect(html).not.toContain('Rest of this exercise')
  })

  it('renders the whole-exercise plan when later sets have known weights', async () => {
    const html = await render({ currentlyLoadedKg: 80, upcomingWeightsKg: [105, 110], previousTargetKg: 95 })
    expect(html).toContain('Rest of this exercise')
    expect(html).toContain('Remove 1×5kg per side · Add 1×15kg per side') // 80 to 100 kg
    expect(html).toContain('Next jump, off last time (95kg)')
  })

  it('renders the plan without a loaded baseline', async () => {
    const html = await render({ upcomingWeightsKg: [105, 110] })
    expect(html).toContain('Rest of this exercise')
  })

  it('offers no next jump on a warm-up set', async () => {
    const html = await render({ isCurrentSetWarmup: true, anyWorkingSetConfirmed: true, upcomingWeightsKg: [60], previousTargetKg: 95 })
    expect(html).toContain('Rest of this exercise')
    expect(html).not.toContain('Next jump')
  })
})
