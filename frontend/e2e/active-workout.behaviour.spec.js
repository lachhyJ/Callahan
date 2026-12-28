import { test, expect } from '@playwright/test'
import {
  api, blockTemplateWrites, card, clearRests, EX, GYM_A, holdCountdown, logSet, openWorkout, reps, reseed, restBar, row,
  saved, setsOf, startClock, tickButton, typeButton, weight,
} from './helpers.js'

// What the workout page does, not how it looks. Finds things by label and by the
// set-<exercise>-<set> ids, so the page's markup can move between files under it.

test.use({ actionTimeout: 5000 })

let templateWrites

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-light', 'behaviour is the same in both themes')
  await startClock(page)
  templateWrites = await blockTemplateWrites(page)
  await openWorkout(page)
})

const requestsTo = (page, path) => {
  const bodies = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === path) bodies.push(r.postDataJSON())
  })
  return bodies
}
const notes = (page) => page.getByPlaceholder(/note/i).nth(EX.deadlift)
const slot = (b) => [b.exerciseName, b.nextSetNumber, b.totalSets]

test.describe('ticking', () => {
  test('starts the rest, and a second tap un-ticks it unless it is a double tap', async ({ page }) => {
    const tick = tickButton(row(page, EX.pogo, 0))
    await tick.click()
    await tick.click()
    await expect(tick).toHaveAccessibleName('Mark set incomplete')
    await expect(restBar(page)).toContainText(/0:4[45]/)

    await page.clock.runFor(400)
    await tick.click()
    await expect(tick).toHaveAccessibleName('Mark set complete')
  })

  test('needs reps', async ({ page }) => {
    const r = row(page, EX.pogo, 0)
    await reps(r).fill('')
    await tickButton(r).click()
    await expect(page.getByRole('alertdialog', { name: 'Missing info' })).toContainText(/reps/)
    await expect(tickButton(r)).toHaveAccessibleName('Mark set complete')
    await expect(restBar(page)).toBeHidden()
  })
})

test.describe('editing', () => {
  test('the first working weight and reps fill the unticked sets below, and re-ramp the warm-up', async ({ page }) => {
    const sets = [0, 1, 2, 3, 4].map((i) => row(page, EX.deadlift, i))
    await logSet(page, EX.deadlift, 2, { kg: '90', n: '3' })
    const rampBefore = await weight(sets[0]).inputValue()
    await weight(sets[1]).fill('100')
    await weight(sets[1]).blur()
    await reps(sets[1]).fill('6')

    for (const i of [3, 4]) {
      await expect(weight(sets[i])).toHaveValue('100')
      await expect(reps(sets[i])).toHaveValue('6')
    }
    await expect(weight(sets[2])).toHaveValue('90')
    await expect(reps(sets[2])).toHaveValue('3')
    expect(Number(await weight(sets[0]).inputValue())).toBeGreaterThan(Number(rampBefore))
  })

  test('changing a set to a warm-up moves it above the working sets', async ({ page }) => {
    await weight(row(page, EX.deadlift, 3)).fill('33')
    await typeButton(row(page, EX.deadlift, 3)).click()
    await page.getByRole('button', { name: 'Warmup' }).click()
    expect((await setsOf(page, EX.deadlift)).map((s) => s.type)).toEqual(['Warmup', 'Warmup', 'Normal', 'Normal', 'Normal'])
  })
})

test.describe('rows', () => {
  const removeSet = async (page, ex, set) => {
    await typeButton(row(page, ex, set)).click()
    await page.getByRole('button', { name: 'Remove set' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove set' }).click()
  }
  const addSet = (page, ex) => page.getByRole('button', { name: '+ Add set' }).nth(ex)

  test('a removed warm-up comes back in its place before any new set', async ({ page }) => {
    await removeSet(page, EX.deadlift, 0)
    await expect(row(page, EX.deadlift, 4)).toHaveCount(0)
    await addSet(page, EX.deadlift).click()
    await expect(row(page, EX.deadlift, 4)).toBeVisible()
    expect((await setsOf(page, EX.deadlift)).map((s) => s.type)).toEqual(['Warmup', 'Normal', 'Normal', 'Normal', 'Normal'])
    await addSet(page, EX.deadlift).click()
    expect((await setsOf(page, EX.deadlift)).at(-1).type).toBe('Normal')
    await expect(row(page, EX.deadlift, 5)).toBeVisible()
  })

  test('a long press moves the typed values and leaves Previous where it was', async ({ page }) => {
    await weight(row(page, EX.deadlift, 4)).fill('77')
    const previous = (await setsOf(page, EX.deadlift)).map((s) => s.previous?.weightKg)
    await typeButton(row(page, EX.deadlift, 4)).scrollIntoViewIfNeeded()
    await typeButton(row(page, EX.deadlift, 4)).hover()
    await page.mouse.down()
    await page.clock.runFor(500)
    await page.mouse.up()
    await page.getByRole('button', { name: 'Move set up' }).click()

    await expect(weight(row(page, EX.deadlift, 3))).toHaveValue('77')
    expect((await setsOf(page, EX.deadlift)).map((s) => s.previous?.weightKg)).toEqual(previous)
  })
})

test.describe('supersets', () => {
  test('only the last member of a round rests', async ({ page }) => {
    const rests = requestsTo(page, '/api/resttimer/schedule')
    const progress = requestsTo(page, '/api/resttimer/progress')
    await logSet(page, EX.incline, 0)
    await expect(restBar(page)).toBeVisible() // a warm-up rests on its own
    await page.getByRole('button', { name: 'Skip' }).click()

    await logSet(page, EX.incline, 1)
    await expect(restBar(page)).toBeHidden()
    await expect.poll(() => progress.map(slot)).toContainEqual(['Pull-up', 1, 4])

    rests.length = 0
    await logSet(page, EX.pullUp, 0)
    await expect(restBar(page)).toBeVisible()
    await expect.poll(() => rests.map(slot)).toEqual([['Incline DB Press', 3, 4]])
  })

  test('removing a member leaves its partner on its own', async ({ page }) => {
    await card(page, 'Pull-up').click()
    await page.getByRole('button', { name: 'Remove exercise' }).click()
    await expect(card(page, 'Pull-up')).toHaveCount(0)
    const incline = (await saved(page)).exercises[EX.incline]
    expect([incline.exerciseName, incline.supersetWithNext]).toEqual(['Incline DB Press', false])
  })
})

test('a rest can be lengthened, shortened and skipped, and runs out', async ({ page }) => {
  await clearRests()
  const rests = requestsTo(page, '/api/resttimer/schedule')
  await logSet(page, EX.deadlift, 1)
  await expect.poll(() => rests.length).toBe(1)
  // The warm-up is still unticked, so it is what comes next.
  expect(rests[0]).toMatchObject({ durationSeconds: 150, nextSetNumber: 1, totalSets: 5, warmupSets: 1 })

  await page.getByRole('button', { name: '+15' }).click()
  await expect(restBar(page)).toContainText(/2:4[345]/)
  await page.getByRole('button', { name: '-15' }).click()
  await page.getByRole('button', { name: '-15' }).click()
  await expect(restBar(page)).toContainText(/2:1[2345]/)
  await expect.poll(() => rests.length).toBe(4)

  const ctx = await api()
  const watch = async () => (await (await ctx.get('/api/resttimer/current')).json()).exerciseName
  await expect.poll(watch).toBe(rests.at(-1).exerciseName)
  await ctx.dispose()

  await page.clock.runFor(136_000)
  await expect(restBar(page)).toBeHidden()

  await logSet(page, EX.deadlift, 2)
  await page.getByRole('button', { name: 'Skip' }).click()
  await expect(restBar(page)).toBeHidden()
})

test('a rest length can be typed or picked, for one exercise or a whole superset', async ({ page }) => {
  for (const [label, picked] of [['Rest time for Trap Bar Deadlift', 120], ['Superset rest time for the Incline DB Press group', 60]]) {
    templateWrites.length = 0
    const field = page.getByLabel(label)
    await field.click()
    await page.getByRole('button', { name: `${picked}s`, exact: true }).click()
    await expect(field).toHaveValue(String(picked))
    await expect(field).toBeFocused() // a preset must not close the keyboard
    await field.fill('75')
    await field.blur()
    await page.clock.runFor(200)
    await expect(page.locator('.rest-presets')).toHaveCount(0)
    await expect.poll(() => templateWrites.map((w) => Object.values(w.body))).toEqual([[picked], [75]])
  }
})

test('a weight can be typed in pounds', async ({ page }) => {
  const kg = weight(row(page, EX.deadlift, 1))
  await kg.click()
  await page.getByRole('button', { name: 'kg', exact: true }).click()
  await kg.fill('225')
  await page.getByRole('button', { name: 'lb', exact: true }).click()
  await expect(kg).toHaveValue('102')
  await expect(kg).toBeFocused()
})

test('a breather counts down on the set that is due', async ({ page }) => {
  const rests = requestsTo(page, '/api/resttimer/schedule')
  await logSet(page, EX.splitSquat, 0)
  await page.getByRole('button', { name: 'Breather', exact: true }).first().click()
  await expect(restBar(page)).toContainText(/0:(20|1\d)/)
  await expect.poll(() => rests.map((r) => [r.nextSetNumber, r.durationSeconds])).toEqual([[2, 150], [2, 20]])
})

test.describe('holds', () => {
  const start = (page) => row(page, EX.plank, 0).getByRole('button', { name: 'Start' })

  test('run both sides, then tick the set', async ({ page }) => {
    await start(page).click()
    await expect(holdCountdown(page)).toBeVisible()
    await page.clock.runFor(26_000)
    await expect(page.getByText(/side 2 in/)).toBeVisible()
    await page.clock.runFor(60_000)
    await expect(tickButton(row(page, EX.plank, 0))).toHaveAccessibleName('Mark set incomplete')
    expect((await setsOf(page, EX.plank))[0]).toMatchObject({ durationSeconds: '20', completed: true })
  })

  test('stay with their row when an exercise above is removed', async ({ page }) => {
    await start(page).click()
    await card(page, 'Pogo Jumps').click()
    await page.getByRole('button', { name: 'Remove exercise' }).click()
    await expect(row(page, EX.plank - 1, 0).getByRole('button', { name: 'Stop' })).toBeVisible()
    await page.clock.runFor(90_000)
    await expect(tickButton(row(page, EX.plank - 1, 0))).toHaveAccessibleName('Mark set incomplete')
  })
})

test.describe('rearranging', () => {
  const order = async (page) => (await saved(page)).exercises.map((e) => e.exerciseName)

  for (const keep of [true, false]) {
    test(`moves past a whole superset, and ${keep ? 'saves' : 'does not save'} the order`, async ({ page }) => {
      await page.getByRole('button', { name: 'Rearrange exercises' }).last().click()
      await page.getByRole('button', { name: 'Move Bulgarian Split Squat (Barbell) down' }).click()
      await page.getByRole('button', { name: 'Remove Pogo Jumps' }).click()
      await page.getByRole('button', { name: 'Remove exercise' }).click()
      await page.getByRole('button', { name: 'Done' }).last().click()
      expect((await order(page)).slice(0, 4)).toEqual(
        ['Trap Bar Deadlift', 'Incline DB Press', 'Pull-up', 'Bulgarian Split Squat (Barbell)'])

      await page.getByRole('button', { name: 'Finish' }).last().click()
      await page.getByRole('button', { name: 'Discard workout' }).click()
      const box = page.getByRole('checkbox', { name: /Keep the new exercise order/ })
      await box.setChecked(keep)
      await page.getByRole('alertdialog').getByRole('button', { name: 'Discard workout' }).click()
      await expect(page).toHaveURL(/\/$/)
      const layouts = templateWrites.filter((w) => w.path.endsWith(`/${GYM_A}/layout`))
      // All seven slots, the removed one back at the top.
      expect(layouts.map((w) => w.body.items.map((s) => s.supersetWithNext))).toEqual(
        keep ? [[false, false, true, false, false, true, false]] : [])
    })
  }
})

test('a reload or a visit elsewhere keeps the workout', async ({ page }) => {
  await logSet(page, EX.deadlift, 1, { kg: '88', n: '5' })
  await notes(page).fill('felt good')
  const { startedAt } = await saved(page)

  await page.goto('/dashboard')
  await expect(page.getByText(/Resting — Trap Bar Deadlift/)).toBeVisible()
  await page.goto('/workout/4') // another workout's link comes back to this one
  await expect(page).toHaveURL(new RegExp(`/workout/${GYM_A}$`))

  await expect(tickButton(row(page, EX.deadlift, 1))).toHaveAccessibleName('Mark set incomplete')
  await expect(weight(row(page, EX.deadlift, 1))).toHaveValue('88')
  await expect(notes(page)).toHaveValue('felt good')
  await expect(restBar(page)).toBeVisible()
  expect((await saved(page)).startedAt).toBe(startedAt)
})

test.describe('finishing', () => {
  test.afterAll(reseed)

  const save = async (page) => {
    await page.getByRole('button', { name: 'Finish' }).last().click()
    await page.getByRole('button', { name: 'Save workout' }).click()
    await page.getByRole('button', { name: 'Save anyway' }).click()
  }

  test('saves what was logged, and a failed save loses nothing', async ({ page }) => {
    await logSet(page, EX.deadlift, 0, { kg: '50', n: '5' })
    await logSet(page, EX.deadlift, 1, { kg: '100', n: '4' })
    await row(page, EX.plank, 0).getByLabel('Hold seconds').fill('25')
    await tickButton(row(page, EX.plank, 0)).click()
    await notes(page).fill('felt good')

    const sessions = '**/api/workoutsessions'
    await page.route(sessions, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 500, headers: { 'Access-Control-Allow-Origin': '*' }, json: {} }) : route.fallback()))
    await save(page)
    await expect(page.getByText(/failed \(500\)/)).toBeVisible()
    expect((await setsOf(page, EX.deadlift))[1].completed).toBe(true)

    await page.unroute(sessions)
    const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/api/workoutsessions'))
    await page.getByRole('button', { name: 'Save workout' }).click()
    await page.getByRole('button', { name: 'Save anyway' }).click()
    const body = (await sent).postDataJSON()
    expect(JSON.stringify(body.exerciseNotes)).toContain('felt good')
    expect(body.sets.map((s) => [s.setType, s.setOrder, s.weightKg, s.reps, s.durationSeconds ?? null])).toEqual([
      ['Warmup', 0, 50, 5, null], ['Normal', 1, 100, 4, null], ['Normal', 0, 0, 0, 25],
    ])
    expect(body.sets.every((s) => s.completedAt)).toBe(true)

    await expect(page).toHaveURL(/\/dashboard$/)
    expect(await saved(page)).toBeNull()
    const ctx = await api()
    const stored = (await (await ctx.get('/api/workoutsessions')).json()).find((s) => s.startedAt?.startsWith('2026-09-08'))
    await ctx.dispose()
    await page.goto(`/sessions/${stored.id}`)
    await expect(page.getByText('felt good')).toBeVisible()
    await expect(page.getByText(/100 ?kg/).first()).toBeVisible()
  })

  test('discarding stores nothing', async ({ page }) => {
    const ctx = await api()
    const count = async () => (await (await ctx.get('/api/workoutsessions')).json()).length
    const before = await count()
    await logSet(page, EX.deadlift, 1)
    await page.getByRole('button', { name: 'Finish' }).last().click()
    await page.getByRole('button', { name: 'Discard workout' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Discard workout' }).click()
    await expect(page).toHaveURL(/\/$/)
    expect(await saved(page)).toBeNull()
    expect(await count()).toBe(before)
    await ctx.dispose()
  })
})

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true })

  test('a tap ticks once', async ({ page }) => {
    const tick = tickButton(row(page, EX.pogo, 0))
    await tick.tap()
    await page.clock.runFor(1000)
    await expect(tick).toHaveAccessibleName('Mark set incomplete')
  })
})
