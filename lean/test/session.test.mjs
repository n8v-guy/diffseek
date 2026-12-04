import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'

test('lean session restores an existing tab, changes filters, and uses native Viewed', async t=>{
  const html=await readFile(new URL('../../src/adapters/github/review-page/fixtures/github-pr.html',import.meta.url),'utf8')
  const dom=new JSDOM(html,{url:'https://github.com/octo/repo/pull/8/changes',runScripts:'dangerously',pretendToBeVisual:true})
  const w=dom.window
  const keys=['document','location','sessionStorage','AbortController','MutationObserver']
  Object.assign(globalThis,Object.fromEntries(keys.map(k=>[k,w[k]])),{
    window:w,getComputedStyle:w.getComputedStyle.bind(w),
    requestAnimationFrame:w.requestAnimationFrame.bind(w),cancelAnimationFrame:w.cancelAnimationFrame.bind(w),
    chrome:{runtime:{id:'fixture',sendMessage:async()=>({value:{}})},storage:{local:{get:async()=>({}),set:async()=>{},remove:async()=>{}}}},
  })
  t.after(()=>{chrome.runtime.id='';w.dispatchEvent(new w.PopStateEvent('popstate'));w.close()})
  function until(check){
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{observer.disconnect();reject(Error(String(check)))},4000)
      function observe(){const value=check();if(value){clearTimeout(timer);observer.disconnect();resolve(value)}}
      const observer=new MutationObserver(observe)
      observer.observe(document,{subtree:true,attributes:true,childList:true})
      observe()
    })
  }
  const key='diffseek:filters:octo/repo#8'
  sessionStorage.setItem(key,JSON.stringify({groups:['Docs']}))
  await import('../session.js')
  const docs=document.querySelector('#diff-viewed'),hidden='data-diffseek-filtered-out'
  await until(()=>docs.hasAttribute(hidden))
  document.querySelector('button[aria-label="Filter options"]').click()
  const menu=await until(()=>document.querySelector('.ds-menu'))
  const buttons=[...menu.querySelectorAll('button')]
  buttons.find(b=>b.textContent.endsWith('Docs')).click()
  await until(()=>!docs.hasAttribute(hidden))
  assert.deepEqual(JSON.parse(sessionStorage.getItem(key)),{})
  menu.querySelector('button[aria-label="Mark Added (includes hidden files)"]').click()
  await until(()=>document.querySelector('#diff-new [aria-pressed=true]'))
  w.history.pushState(null,'','/octo/repo/pull/8')
  w.dispatchEvent(new w.PopStateEvent('popstate'))
  assert.equal(document.querySelector('.ds-menu'),null)
})
