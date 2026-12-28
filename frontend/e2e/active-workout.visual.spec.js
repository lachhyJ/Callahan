import { test, expect } from '@playwright/test'
import { ANCHOR } from './anchor.js'
import { blockTemplateWrites, EX, logSet, openWorkout, row, startClock, tickButton, typeButton, weight } from './helpers.js'

// How each state of the workout page looks. The clock is stopped and moved on by
// hand, because most of these show a time.

test.use({ actionTimeout: 5000, contextOptions: { reducedMotion: 'reduce' } })

test.beforeEach(async ({ page }) => {
  await startClock(page)
  await page.clock.pauseAt(new Date(new Date(ANCHOR).getTime() + 1000))
  await blockTemplateWrites(page)
})

async function shot(page, name) {
  await page.addStyleTag({ content: '.build-tag { display: none !important }' })
  await page.clock.runFor(1000) // debounces, scrolls and sheets settle
  await expect.soft(page).toHaveScreenshot(`${name}.png`)
}

const closeMenu = (page) => page.locator('.picker-backdrop').click({ position: { x: 5, y: 200 } })
const button = (page, name) => page.getByRole('button', { name })

test('a fresh workout, top to bottom', async ({ page }) => {
  await openWorkout(page)
  const scroller = page.locator('#app-scroll')
  const { client, total } = await scroller.evaluate((el) => ({ client: el.clientHeight, total: el.scrollHeight }))
  const step = client - 120
  const stops = Math.ceil((total - client) / step) + 1
  for (let i = 0; i < stops; i++) {
    await scroller.evaluate((el, top) => el.scrollTo({ top, behavior: 'instant' }), i * step)
    await shot(page, `fresh-${i + 1}`)
  }
})

test('resting, then half way through a superset round', async ({ page }) => {
  await openWorkout(page)
  await logSet(page, EX.pogo, 0)
  await shot(page, 'resting')
  await button(page, 'Skip').click()
  await logSet(page, EX.incline, 1)
  await shot(page, 'superset-round')
  await page.reload()
  await expect(tickButton(row(page, EX.pogo, 0))).toHaveAccessibleName('Mark set incomplete')
  await shot(page, 'after-a-reload')
})

test('set menu, move popup and rearranging', async ({ page }) => {
  await openWorkout(page)
  const number = typeButton(row(page, EX.deadlift, 2))
  await number.click()
  await shot(page, 'set-menu')
  await closeMenu(page)
  await number.hover()
  await page.mouse.down()
  await page.clock.runFor(500)
  await page.mouse.up()
  await expect(button(page, 'Move set up')).toBeVisible()
  await shot(page, 'move-popup')
  await closeMenu(page)
  await page.locator('#app-scroll').evaluate((el) => el.scrollTo({ top: 0, behavior: 'instant' }))
  await page.clock.runFor(1000)
  await button(page, 'Rearrange exercises').last().click()
  await shot(page, 'rearranging')
})

test('weight toolbar and plate calculator', async ({ page }) => {
  await openWorkout(page)
  await weight(row(page, EX.deadlift, 1)).click()
  await shot(page, 'weight-toolbar')
  await button(page, 'Plate calculator').click()
  await shot(page, 'plate-calculator')
})

test('exercise picker', async ({ page }) => {
  await openWorkout(page)
  await button(page, '+ Add an exercise').click()
  await page.waitForLoadState('networkidle')
  await shot(page, 'exercise-picker')
})

test('a hold, and the gap between its sides', async ({ page }) => {
  await openWorkout(page)
  await row(page, EX.plank, 0).getByRole('button', { name: 'Start' }).click()
  await page.clock.runFor(4000)
  await shot(page, 'hold-running')
  await page.clock.runFor(16_000)
  await expect(page.getByText(/side 2 in/)).toBeVisible()
  await shot(page, 'hold-gap')
})

test('finishing', async ({ page }) => {
  await openWorkout(page)
  await button(page, 'Rearrange exercises').last().click()
  await button(page, 'Move Bulgarian Split Squat (Barbell) down').click()
  await button(page, 'Done').last().click()
  await logSet(page, EX.deadlift, 1)
  await button(page, 'Finish').last().click()
  await shot(page, 'summary')
  await button(page, 'Save workout').click()
  await shot(page, 'finish-with-gaps')
  await button(page, 'Keep logging').click()
  await button(page, 'Discard workout').click()
  await shot(page, 'discard-with-new-order')
})

test('an empty custom workout', async ({ page }) => {
  await page.goto('/workout/custom')
  await expect(page.getByLabel('Session notes')).toBeVisible()
  await shot(page, 'custom-empty')
})

test('a workout that would not load', async ({ page }) => {
  await page.route('**/api/workouttemplates/7/start', (route) =>
    route.fulfill({ status: 500, headers: { 'Access-Control-Allow-Origin': '*' }, json: {} }))
  await page.goto('/workout/7')
  await expect(page.locator('.error')).toBeVisible()
  await shot(page, 'load-error')
})
