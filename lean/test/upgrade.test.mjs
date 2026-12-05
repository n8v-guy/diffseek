import assert from 'node:assert/strict'
import { test } from 'node:test'
import { branches } from '../page.js'
import { classifier, project, restoreSelection, storeSelection } from '../policy.js'

test('existing tab filters round-trip using the production schema', () => {
  const saved={owners:['@docs'],groups:['Docs'],languages:['TypeScript'],statuses:['added'],viewed:['true']}
  const lean=restoreSelection(saved)
  assert.deepEqual(lean,{viewed:['true'],owner:['@docs'],group:['Docs'],format:['TypeScript'],status:['added']})
  assert.deepEqual(JSON.parse(storeSelection(lean)),saved)
  assert.deepEqual(restoreSelection({}),{})
  assert.equal(restoreSelection(null),null)
})

test('visible fallback files are counted but do not become markable', () => {
  const path='a.md'
  const f={path,labels:classifier({})({path}),markable:false}
  const out=project([f],{group:['Docs']},new Set([path]))
  assert.ok(out.visible.has(path))
  assert.deepEqual(out.rows.group.get('Docs'),{total:1,visible:1,read:[],unread:[]})
})

test('base detection normalizes repository but not branch casing', (t) => {
  const previous=globalThis.document
  globalThis.document={querySelectorAll:s=>s.startsWith('script')?
    [{textContent:'{"nameWithOwner":"Octo/Repo","defaultBranch":"main"}'}]:
    [{pathname:'/OCTO/REPO/tree/Release%2FCandidate'}]}
  t.after(()=>{globalThis.document=previous})
  assert.deepEqual(branches('octo/repo'),{ref:'Release/Candidate',nonDefault:true})
})

test('failed replacement body retains the previous listing, content, and freshness', async (t) => {
  const previous={document:globalThis.document,chrome:globalThis.chrome}
  t.after(()=>Object.assign(globalThis,previous))
  globalThis.document={querySelectorAll:()=>[]}
  const key='diffseek:metadata:octo/repo',refreshedAt=Date.now()-8*86400000
  const cached={version:4,files:{'.gitattributes':{blob:'old',text:'*.md group=Trusted'}},pulls:[8],
    overlays:{8:{oid:'head',files:{},refreshedAt:Date.now()}},refreshedAt}
  const writes=[]
  globalThis.chrome={
    runtime:{sendMessage:async ({kind})=>kind==='search'?{value:{'.gitattributes':{blob:'new'}}}:{error:true}},
    storage:{local:{get:async()=>({[key]:cached}),set:async data=>writes.push(data),remove:async()=>{}}}
  }
  const {metadata}=await import('../metadata.js')
  const done=Promise.withResolvers()
  const updates=[]
  const session=metadata('octo/repo',8,()=>true,(files,settled)=>{
    updates.push(files)
    if(settled)done.resolve()
  })
  session.paths(new Map([['README.md','modified']]))
  session.quiet()
  await done.promise
  assert.ok(updates.every(files=>files['.gitattributes']==='*.md group=Trusted'))
  assert.deepEqual(writes,[])
})

test('private raw files start on GitHub so session cookies can authenticate', async (t) => {
  const previous={chrome:globalThis.chrome,fetch:globalThis.fetch}
  t.after(()=>Object.assign(globalThis,previous))
  let listener
  globalThis.chrome={runtime:{onMessage:{addListener:fn=>{listener=fn}}}}
  globalThis.fetch=async (url,options)=>{
    assert.equal(url,'https://github.com/Octo/Private/raw/Release%2FCandidate/docs/.gitattributes')
    assert.equal(options.credentials,'include')
    return new Response('*.md group=Docs')
  }
  await import('../worker.js')
  const result=await new Promise(resolve=>listener({
    kind:'raw',repo:'Octo/Private',ref:'Release/Candidate',path:'docs/.gitattributes'
  },{},resolve))
  assert.deepEqual(result,{value:'*.md group=Docs'})
})
