import { fileURLToPath } from 'node:url'
import { defineConfig, devices } from '@playwright/test'
import { ANCHOR } from './e2e/anchor.js'

// Visual-regression baselines. Viewport is the iPhone 17 Pro Max logical size
// (~/.claude/rules/ui-preview-verification.md) — 440x956, not Playwright's generic
// "iPhone" preset — because that's where this app is actually read.
const PHONE = { width: 440, height: 956 }

export default defineConfig({
  testDir: './e2e',
  // One backend and one database behind every test, so nothing runs side by side.
  // fullyParallel alone still lets spec files and the two projects overlap.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['html', { open: 'never' }]],
  globalSetup: './e2e/global-setup.js',

  // Deliberately off Vite's/ASP.NET's default ports (5173 / 8080). This repo has
  // several sibling worktrees (see `git worktree list`) plus unrelated projects (e.g.
  // FrisScore) that also default to 5173 — reuseExistingServer below will happily
  // treat *anyone's* server on the expected port as "ready", so a shared default port
  // silently runs the suite against the wrong app instead of failing loudly. Confirmed
  // live 2026-09-04: a stray FrisScore dev server on :5173 got screenshotted as if it
  // were Callahan.
  use: {
    baseURL: process.env.PLAYWRIGHT_APP_BASE ?? 'http://localhost:5183',
    storageState: 'e2e/.auth/user.json',
    trace: 'retain-on-failure',
    // Pinned so the calendar and every date the client formats don't depend on
    // whichever zone the machine running the suite is in. See e2e/anchor.js.
    timezoneId: 'Australia/Melbourne',
  },

  expect: {
    toHaveScreenshot: {
      // Exact match. With the clock, timezone and seed pinned (e2e/anchor.js),
      // repeated runs on this machine render identical pixels, so any tolerance
      // only hides real changes: at the previous 100-pixel allowance a new Back
      // button (~80 px) and a changed streak digit (4 px) both passed. If
      // anti-aliasing noise ever shows up (a different machine or OS), raise
      // this to a small number rather than back to 100.
      maxDiffPixels: 0,
    },
  },

  projects: [
    {
      name: 'mobile-light',
      use: { ...devices['Desktop Chrome'], viewport: PHONE, colorScheme: 'light' },
    },
    {
      name: 'mobile-dark',
      use: { ...devices['Desktop Chrome'], viewport: PHONE, colorScheme: 'dark' },
    },
  ],

  // Starts both halves of the stack if they aren't already running (e.g. from
  // .claude/launch.json in another session) — reuseExistingServer means this is safe
  // to run alongside a dev server someone already has up.
  webServer: [
    {
      // --no-launch-profile, not --launch-profile http: launchSettings.json's
      // applicationUrl (8080) otherwise wins over an ASPNETCORE_URLS env var set here
      // — confirmed live 2026-09-04, the env var was silently ignored with
      // --launch-profile. So the profile's other env vars (dev-login gate) are set
      // explicitly below instead of inherited from the profile.
      // The e2e backend gets its own DB, deleted before every start, so the
      // catalog the seed reads is exactly what the migrations create — not
      // whatever a developer's App_Data/callahan.db has accumulated (imported
      // exercises, edited templates), which made the seeded fixture, and so
      // every baseline, differ from machine to machine. global-setup refuses a
      // reused backend that isn't on this file.
      command:
        'rm -f backend/App_Data/e2e.db backend/App_Data/e2e.db-shm backend/App_Data/e2e.db-wal && ' +
        'dotnet run --project backend/Callahan.Api.csproj --no-launch-profile',
      cwd: '..',
      env: {
        ASPNETCORE_ENVIRONMENT: 'Development',
        ConnectionStrings__Default: 'Data Source=App_Data/e2e.db',
        Auth__AllowDevLogin: 'true',
        // Set here so the suite doesn't lean on a developer's user-secrets. Not a
        // real secret: it signs tokens for this throwaway backend only.
        Auth__Username: 'e2e',
        Auth__JwtSecret: 'e2e-only-not-a-real-secret-long-enough-for-hs256',
        // Off the shared default (8080) — see the port-collision note on `use` above.
        ASPNETCORE_URLS: 'http://localhost:8099',
        // The frontend below runs on a non-default origin too, so it needs an
        // explicit CORS allow — appsettings.json only allows :5173.
        Cors__AllowedOrigins__0: 'http://localhost:5183',
        // Pins the backend's clock (Program.cs) so DevSeed and every "today"
        // read match the browser clock the specs pin. See e2e/anchor.js.
        Dev__FixedNow: ANCHOR,
        // A synthetic program doc, so the Program screen renders markdown
        // instead of its "isn't configured" message.
        ProgramDoc__MarkdownPath: fileURLToPath(new URL('./e2e/fixtures/program.md', import.meta.url)),
      },
      // /api/auth/dev-login is POST-only, and Playwright's readiness probe is a GET
      // that only accepts 200-403 as "ready" — an unauthenticated GET to any
      // [Authorize]'d route (401, in range) proves the server is up without a
      // dedicated health endpoint.
      url: 'http://localhost:8099/api/routines',
      reuseExistingServer: true,
      timeout: 60_000,
    },
    {
      command: 'npm run dev -- --port 5183 --strictPort',
      env: { VITE_API_BASE: 'http://localhost:8099' },
      url: 'http://localhost:5183',
      reuseExistingServer: true,
      timeout: 30_000,
    },
  ],
})
