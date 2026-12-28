import { readFileSync } from 'node:fs'
import { expect, request } from '@playwright/test'
import { ANCHOR } from './anchor.js'

const API_BASE = process.env.PLAYWRIGHT_API_BASE ?? 'http://localhost:8099'

// Fixed by a migration: Gym A, with a warm-up, a per-leg exercise, two supersets
// and a timed per-side hold. Exercise positions below are its seeded order.
export const GYM_A = 7
export const EX = { pogo: 0, deadlift: 1, splitSquat: 2, incline: 3, pullUp: 4, calf: 5, plank: 6 }

export async function api() {
  const { origins } = JSON.parse(readFileSync('e2e/.auth/user.json', 'utf8'))
  const token = origins[0].localStorage.find((e) => e.name === 'callahan_token').value
  return request.newContext({ baseURL: API_BASE, extraHTTPHeaders: { Authorization: `Bearer ${token}` } })
}

// Puts the sessions and activities back. It does not restore a template's layout,
// rest seconds or cues, so those writes are blocked instead (blockTemplateWrites).
export async function reseed() {
  const ctx = await api()
  expect((await ctx.post('/api/dev/seed')).ok()).toBe(true)
  await ctx.dispose()
}

// The server's clock is stopped, so rests other tests left behind tie with a new
// one for newest.
export async function clearRests() {
  const ctx = await api()
  let left = 50
  for (;;) {
    const res = await ctx.get('/api/resttimer/current')
    const { timerId } = res.status() === 200 ? await res.json() : {}
    if (!timerId || !(await ctx.post(`/api/resttimer/cancel/${timerId}`)).ok()) break
    if (--left === 0) throw new Error('rests would not clear')
  }
  await ctx.dispose()
}

// A clock that runs. pinClock's never moves, so rests and holds would never end
// and an un-tick would always count as a double tap.
export async function startClock(page) {
  await page.clock.install({ time: new Date(ANCHOR) })
}

// Answers template writes itself, so no test leaves the shared database changed.
export async function blockTemplateWrites(page) {
  const writes = []
  await page.route('**/api/workouttemplates/**', async (route) => {
    const req = route.request()
    if (req.method() === 'GET' || req.method() === 'OPTIONS') return route.fallback()
    writes.push({ path: new URL(req.url()).pathname, body: req.postDataJSON() })
    await route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*' } })
  })
  return writes
}

export async function openWorkout(page, path = `/workout/${GYM_A}`) {
  await page.goto(path)
  await expect(row(page, 0, 0)).toBeVisible()
}

export const row = (page, ex, set) => page.locator(`#set-${ex}-${set}`)
export const card = (page, name) => page.getByRole('button', { name: `Remove ${name}` })
export const tickButton = (r) => r.getByRole('button', { name: /^Mark set (in)?complete$/ })
export const weight = (r) => r.locator('input[inputmode="decimal"]')
export const reps = (r) => r.locator('input[inputmode="numeric"]')
export const typeButton = (r) => r.locator('button').first()
export const restBar = (page) => page.locator('.rest-bar')
export const holdCountdown = (page) => page.locator('.hold-countdown')

export const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('callahan_active_workout')))
export const setsOf = async (page, ex) => (await saved(page)).exercises[ex].sets

// Fills in what a row lacks, then ticks it.
export async function logSet(page, ex, set, { kg = '40', n = '8' } = {}) {
  const r = row(page, ex, set)
  if (await weight(r).count()) await weight(r).fill(kg)
  await reps(r).fill(n)
  await tickButton(r).click()
  await expect(tickButton(r)).toHaveAccessibleName('Mark set incomplete')
}
