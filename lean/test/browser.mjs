import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from '@playwright/test'

const live=process.argv.includes('--live')
const artifact=resolve('.output/lean-chrome')
const context=await chromium.launchPersistentContext('',{
  channel:'chromium',
  executablePath:process.env.DIFFSEEK_CHROMIUM_PATH,
  args:['--disable-extensions-except='+artifact,'--load-extension='+artifact],
})
async function liveReview(){
  const url=process.env.DIFFSEEK_LIVE_PR_URL??'https://github.com/sha-tm/diffseek-test-data/pull/1/changes?new_files_changed=true'
  const state=JSON.parse(await readFile(process.env.DIFFSEEK_GITHUB_STORAGE_STATE,'utf8'))
  await context.addCookies(state.cookies)
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker')
  // Review the signed-in fixture without changing its server-side viewed state.
  await worker.evaluate(()=>chrome.storage.local.set({'diffseek:filter-defaults':{hidden:[],viewed:[]}}))
  const page=context.pages()[0]
  page.setDefaultTimeout(90000)
  await page.goto(url,{waitUntil:'domcontentloaded'})
  await page.locator('[data-ds-circle]').first().waitFor()
  await page.getByRole('button',{name:'Filter options',exact:true}).last().click()
  const filters=page.locator('.ds-menu')
  const count=filters.locator('.ds-count').filter({hasText:/\d+\/\d+/}).first()
  await count.waitFor()
  await filters.getByRole('button',{name:/Added$/}).click()
  await page.locator('[data-diffseek-filtered-out]').first().waitFor({state:'attached'})
  await page.reload({waitUntil:'domcontentloaded'})
  await page.locator('[data-diffseek-filtered-out]').first().waitFor({state:'attached'})
  console.log('Lean Chrome signed-in review: catalog, counts, filters, and reload passed')
}
async function fixtureReview(){
  const path='/octo/repo/pull/8/changes',url='https://github.com'+path
  const fixture=await readFile('src/adapters/github/review-page/fixtures/github-pr.html','utf8')
  await context.route(url,route=>route.fulfill({contentType:'text/html',body:fixture}))
  await context.addInitScript(()=>{
    const key='diffseek:filters:octo/repo#8'
    if(sessionStorage.getItem(key)===null)sessionStorage.setItem(key,JSON.stringify({groups:['Docs']}))
  })
  const page=context.pages()[0]
  await page.goto(url)
  const docs=page.locator('#diff-viewed'), marker='data-diffseek-filtered-out'
  await docs.waitFor({state:'hidden'})
  await page.getByRole('button',{name:'Filter options'}).click()
  const filters=page.locator('.ds-menu')
  await filters.waitFor()
  await filters.getByRole('button',{name:/Docs$/}).click()
  await docs.waitFor({state:'visible'})
  await page.reload()
  await page.locator('[data-ds-circle]').first().waitFor()
  assert.equal(await docs.getAttribute(marker),null)
  await page.getByRole('button',{name:'Filter options'}).click()
  const category=filters.getByRole('button',{name:'Mark Added (includes hidden files)'})
  await category.click()
  await page.locator('#diff-new [aria-pressed=true]').waitFor()
  assert.equal(await docs.getAttribute(marker),null)
  console.log('Lean Chrome package: upgrade selection, filter, reload and native Viewed passed')
}
try{
  if(live)await liveReview()
  else await fixtureReview()
}finally{
  await context.close()
}
