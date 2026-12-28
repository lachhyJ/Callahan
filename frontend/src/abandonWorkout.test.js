import { beforeEach, expect, it, vi } from 'vitest'
import { installStorageStub } from './test/storageStub'

const api = vi.hoisted(() => ({ cancelRestTimer: vi.fn(async () => {}), clearRestProgress: vi.fn(async () => {}), scheduleRestTimer: vi.fn() }))
vi.mock('./api/client', () => api)
globalThis.window ??= Object.assign(new EventTarget(), { location: {} })

const { abandonWorkout } = await import('./abandonWorkout')
const store = installStorageStub()

beforeEach(() => {
  store.clear()
  vi.clearAllMocks()
})

it('drops the workout, its rest and what the watch shows', () => {
  store.set('callahan_active_workout', '{"templateId":1}')
  store.set('callahan_rest_timer', '{"timerId":"t1"}')
  store.set('unrelated', 'kept')
  abandonWorkout()
  expect([...store.keys()]).toEqual(['unrelated'])
  expect(api.cancelRestTimer).toHaveBeenCalledWith('t1')
  expect(api.clearRestProgress).toHaveBeenCalledOnce()
})

it('leaves the server alone when no workout is open', () => {
  abandonWorkout()
  expect(api.clearRestProgress).not.toHaveBeenCalled()
})
