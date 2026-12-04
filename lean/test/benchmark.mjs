import assert from 'node:assert/strict'
import { appendFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { chromium } from '@playwright/test'
import { installLiveWaits, readChurn, resetChurn, untilDom } from '../../src/app/review/live-wait.ts'
import {
  defaultLivePrUrl, emptyGithubRequestCounts, expectedGeneratedTotal, noteGithubRequest, parseStorageCookies,
} from '../../src/app/review/live-perf.support.ts'

// Both builds run on the same live fixture under the same externally observed endpoints.
const url = defaultLivePrUrl
const target = new URL(url)
const pull = target.pathname.replace(/\/changes$/, '')
const pulls = pull.replace(/\/pull\/\d+$/, '/pulls')
const guard = 90_000
const actionGuard = 300_000
const panel = '[role="region"][id^="diff-"]'
const row = '[role="tree"] [role="treeitem"]:not([aria-expanded])'
const hidden = row + '[data-diffseek-filtered-out]:not([data-diffseek-filtered-out="false"])'
const progress = '[class*="hide-viewed-progress-on-small"] .sr-only'
const builds = {
  production: {
    dir: '.output/chrome-mv3',
    control: '[data-diffseek-viewed-action]',
    menu: '[data-diffseek="filters"]',
    statuses: '.diffseek-menu-row:has([data-filter-kind="statuses"]) .diffseek-menu-count',
    added: '[data-filter-kind="statuses"][data-filter-value="added"]',
    generated: '[data-diffseek-menu-count-action][data-viewed-facet="generated"][data-viewed-value="true"]',
  },
  rewrite: {
    dir: '.output/lean-chrome',
    control: '[data-ds-circle]',
    menu: '.ds-menu',
    statuses: '.ds-count[data-ds-key^=\'["status",\']',
    added: '[data-ds-key=\'["status","added"]\']',
    generated: 'button[aria-label="Unmark Generated files (includes hidden files)"]',
  },
}
const storage = process.env.DIFFSEEK_GITHUB_STORAGE_STATE
assert(storage, 'Signed-in fixture storage state is required')
const cookies = parseStorageCookies(JSON.parse(storage.trim().startsWith('{') ? storage : await readFile(storage, 'utf8')))
const rounds = Number(process.env.DIFFSEEK_COMPARE_ROUNDS ?? '3')
assert(Number.isInteger(rounds) && rounds >= 2 && rounds <= 10, 'Use 2–10 paired rounds')
const samples = []
const failures = []
let files
function ms() { return Math.round(performance.now()) }
const present = (page, selector, description, timeout = guard) =>
  untilDom(page, { kind: 'present', selector }, timeout, description)
async function viewed(page, n, timeout = guard) {
  const pattern = '^' + n + ' of [1-9]\\d* files viewed$'
  const value = await untilDom(page, { kind: 'text', selector: progress, pattern }, timeout, 'GitHub Viewed count ' + n)
  return Number(/ of (\d+) files/.exec(value)[1])
}
async function ready(page, build) {
  await page.waitForFunction(({ statuses, files }) => {
    const totals = Array.from(document.querySelectorAll(statuses), e => /^\d+\/(\d+)$/.exec(e.textContent.trim()))
    return totals.length > 0 && totals.every(Boolean) && totals.reduce((sum, m) => sum + Number(m[1]), 0) === files
  }, { statuses: build.statuses, files })
}
async function menu(page, build) {
  await untilDom(page, { kind: 'filter-button-ready' }, guard, 'interactive filter button')
  const button = page.getByRole('button', { name: 'Filter options', exact: true }).last()
  for (let attempt = 0; attempt < 3; attempt++) {
    await button.click({ timeout: guard })
    try { await present(page, build.menu, 'DiffSeek menu', 2500); return }
    catch (error) { if (attempt === 2) throw error }
  }
}
async function closeMenu(page, build) {
  if (!await page.locator(build.menu).count()) return
  await page.keyboard.press('Escape')
  await untilDom(page, { kind: 'absent', selector: build.menu }, guard, 'closed menu')
}
async function goFiles(page) {
  const anchored = page.locator('#prs-files-anchor-tab')
  const tab = await anchored.count() ? anchored.first() : page.getByRole('link', { name: 'Files changed' }).first()
  await tab.click({ timeout: guard })
  await page.waitForURL(/\/changes(?:[?#]|$)/)
}
async function overview(page) {
  await page.getByRole('link', { name: /^(Overview|Conversation)/ }).first().click({ timeout: guard })
  await page.waitForURL(/\/pull\/\d+(?:[?#].*)?$/)
}
async function size(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  const values = await Promise.all(entries.map(e => e.isDirectory() ? size(join(dir, e.name)) : stat(join(dir, e.name)).then(x => x.size)))
  return values.reduce((sum, n) => sum + n, 0)
}
const packageBytes = Object.fromEntries(await Promise.all(Object.entries(builds).map(async ([name, build]) => [name, await size(build.dir)])))

async function run(name, round) {
  const build = builds[name], artifact = resolve(build.dir)
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + artifact, '--load-extension=' + artifact],
  })
  let stage = 'setup', page
  try {
    await context.addCookies(cookies)
    await installLiveWaits(context)
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: guard })
    await worker.evaluate(() => chrome.storage.local.set({ 'diffseek:filter-defaults': { hidden: [], viewed: [] } }))
    page = context.pages()[0]
    page.setDefaultTimeout(guard)
    const ids = () => page.locator(hidden).evaluateAll(rows => rows.map(e => e.id).sort())
    async function measure(phase, fn) {
      stage = phase
      await resetChurn(page)
      const requests = emptyGithubRequestCounts()
      let viewedWrites = 0
      const statuses = []
      const isViewedWrite = request => request.method() !== 'GET' && new URL(request.url()).pathname === pull + '/file_review'
      const onResponse = response => { if (isViewedWrite(response.request())) statuses.push(response.status()) }
      const onRequest = request => {
        noteGithubRequest(requests, request.url())
        if (isViewedWrite(request)) viewedWrites++
      }
      context.on('request', onRequest)
      context.on('response', onResponse)
      try {
        const start = ms(), values = await fn(start)
        const expected = phase === 'cold auto-view' || phase === 'unmark generated' ? expectedGeneratedTotal : ['mark one', 'unmark one'].includes(phase) ? 1 : 0
        if (expected) {
          const limit = ms() + guard
          while (statuses.length < expected && ms() < limit) await new Promise(resolve => setTimeout(resolve, 50))
          assert.equal(statuses.length, expected, 'expected GitHub file-review responses')
          assert(statuses.every(status => status >= 200 && status < 300), 'GitHub rejected a Viewed write')
          values.ackMs = ms() - start
        }
        const churn = await readChurn(page)
        const result = {
          build: name, round, phase, ...values, ...requests, viewedWrites, ...churn,
          treeNetLoss: Math.max(0, churn.treeRowsRemoved - churn.treeRowsReadded),
          panelNetLoss: Math.max(0, churn.panelsRemoved - churn.panelsReadded),
        }
        samples.push(result)
        console.log('DIFFSEEK_COMPARE_SAMPLE ' + JSON.stringify(result))
        return result
      } finally {
        context.off('request', onRequest)
        context.off('response', onResponse)
      }
    }
    const load = (phase, navigate, restored, auto = false) => measure(phase, async start => {
      await navigate()
      assert.equal(new URL(page.url()).pathname, target.pathname, 'expected signed-in /changes view')
      assert.equal(await page.getByRole('link', { name: 'Sign in', exact: true }).count(), 0, 'test session is signed in')
      await page.locator(build.control).filter({ visible: true }).first().waitFor({ state: 'visible' })
      const firstMs = ms() - start
      files ??= await viewed(page, 0)
      const menuStart = ms()
      await menu(page, build)
      const menuMs = ms() - menuStart
      await ready(page, build)
      if (restored) {
        await page.waitForFunction(({ selector, expected }) =>
          JSON.stringify(Array.from(document.querySelectorAll(selector), e => e.id).sort()) === JSON.stringify(expected),
        { selector: hidden, expected: restored })
      }
      const readyMs = ms() - start
      const n = await viewed(page, auto ? expectedGeneratedTotal : 0, auto ? actionGuard : guard)
      await untilDom(page, { kind: 'count', selector: panel, count: n }, guard, 'all GitHub diff panels')
      return { firstMs, menuMs, readyMs, completeMs: ms() - start, files: n, hiddenFiles: (await ids()).length }
    })
    await load('cold', () => page.goto(url, { waitUntil: 'domcontentloaded' }))
    const filtered = await measure('toggle off', async start => {
      await page.locator(build.added).click()
      await page.waitForFunction(selector => document.querySelectorAll(selector).length > 0, hidden)
      return { completeMs: ms() - start, hiddenFiles: (await ids()).length }
    })
    assert(filtered.hiddenFiles > 0, 'Added must hide at least one path')
    const selected = await ids()
    await closeMenu(page, build)
    await page.locator('a[href="' + pulls + '"]').first().click()
    await page.waitForURL(/\/pulls(?:[?#]|$)/)
    await load('restored', async () => {
      await page.locator('a[href$="' + pull + '"]').first().click()
      await page.waitForURL(/\/pull\/\d+(?:[?#].*)?$/)
      await goFiles(page)
    }, selected)
    await measure('toggle on', async start => {
      await page.locator(build.added).click()
      await untilDom(page, { kind: 'absent', selector: hidden }, guard, 'all Added paths shown')
      return { completeMs: ms() - start, hiddenFiles: 0 }
    })
    await load('warm', () => page.reload({ waitUntil: 'domcontentloaded' }))
    await closeMenu(page, build)
    await overview(page)
    await load('hot', () => goFiles(page))
    await closeMenu(page, build)
    const controls = page.locator(row).locator(build.control)
    const button = controls.and(page.locator('[aria-pressed="false"]')).first()
    await measure('mark one', async start => {
      await button.click()
      await viewed(page, 1)
      return { completeMs: ms() - start }
    })
    await measure('unmark one', async start => {
      await controls.and(page.locator('[aria-pressed="true"]')).first().click()
      await viewed(page, 0)
      return { completeMs: ms() - start }
    })
    await worker.evaluate(() => chrome.storage.local.clear())
    await page.close()
    page = await context.newPage()
    page.setDefaultTimeout(guard)
    await load('cold auto-view', () => page.goto(url, { waitUntil: 'domcontentloaded' }), undefined, true)
    await measure('unmark generated', async start => {
      await page.locator(build.generated).click({ timeout: actionGuard })
      await viewed(page, 0, actionGuard)
      return { completeMs: ms() - start }
    })
  } catch (error) {
    failures.push({ build: name, round, stage, error: String(error.message).split('\n').slice(0, 7).join('\n') })
    console.warn('DIFFSEEK_COMPARE_FAILURE ' + JSON.stringify(failures.at(-1)))
  } finally { await context.close() }
}

for (let round = 1; round <= rounds; round++) {
  for (const name of round % 2 ? ['production', 'rewrite'] : ['rewrite', 'production']) {
    await run(name, round)
  }
}
const median = values => {
  const sorted = values.slice().sort((a, b) => a - b)
  const i = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2
}
const keys = ['firstMs', 'menuMs', 'readyMs', 'completeMs', 'ackMs', 'files', 'hiddenFiles', 'total', 'search', 'metadata', 'other', 'viewedWrites', 'mutations', 'treeRowsRemoved', 'treeRowsReadded', 'treeNetLoss', 'panelsRemoved', 'panelsReadded', 'panelNetLoss']
const summary = ['### Live DiffSeek build comparison', '', 'Same Chromium runner and signed-in PR; medians in milliseconds or counts. Cells are production → rewrite.', '', '| Scenario | Paired n | ' + keys.join(' | ') + ' |', '|---|---|' + keys.map(() => '---:').join('|') + '|']
for (const phase of new Set(samples.map(sample => sample.phase))) {
  const grouped = samples.filter(sample => sample.phase === phase)
  const paired = grouped.filter(sample => grouped.some(other => other.round === sample.round && other.build !== sample.build))
  const values = keys.map(key => ['production', 'rewrite'].map(build => {
    const nums = paired.filter(sample => sample.build === build).map(sample => sample[key]).filter(Number.isFinite)
    return nums.length ? median(nums) : 'n/a'
  }).join(' → '))
  summary.push('| ' + [phase, paired.length / 2, ...values].join(' | ') + ' |')
}
summary.push('', 'Uncompressed extension bytes: ' + packageBytes.production + ' → ' + packageBytes.rewrite + '.')
summary.push('', 'Implementation-specific reconcile/rebuild counters are not comparable; shared browser-observed DOM churn is reported instead.')
if (failures.length) summary.push('', failures.length + ' failed build/scenario attempts. See logs and raw data.')
const report = { url, files, rounds, packageBytes, samples, failures }
await mkdir('.cache', { recursive: true })
await writeFile('.cache/live-compare.json', JSON.stringify(report, null, 2) + '\n')
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary.join('\n') + '\n')
console.log(summary.join('\n'))
if (failures.length) process.exitCode = 1
