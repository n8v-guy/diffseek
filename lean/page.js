const all=(root,selector)=>Array.from(root?.querySelectorAll(selector)??[])
export function name(el) {
  return (el?.getAttribute('aria-label') ?? (el?.getAttribute('aria-labelledby')??'').split(/\s+/).map(id=>document.getElementById(id)?.textContent??'').join(' ')).trim()
}
export const tree=()=>all(document,'[role=tree]').find(el=>/^file tree$/i.test(name(el)))??null
const item='[role=treeitem]', region='[role=region],section[aria-labelledby],section[aria-label]',header='[data-diff-header-wrapper="true"]'
const icons={'file-added':'added','file-removed':'deleted','file-moved':'renamed','file-diff':'modified'}
const clean=s=>s?.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'').trim()
export const rowPath=r=>r.id.replace(/^(?:file-tree-item-|file-tree-item:)/,'')
function regionAnchor(el) {
  return [el.id,el.getAttribute('aria-labelledby'),el.querySelector('[id^="diff-"]')?.id].filter(Boolean).flatMap(x=>x.split(/\s+/)).find(x=>/^diff-.+/.test(x))
}
function index() {
  const byAnchor=new Map(),byPath=new Map()
  function add(map,key,r){if(key) map.set(key,map.has(key)?null:r)}
  for(const r of all(document,region)) {
    if(name(r).startsWith('Loading ')) continue
    add(byAnchor,regionAnchor(r),r)
    const h=r.querySelector(header)
    const candidates=new Set(all(h,'a, [data-path], [title], [dir=auto]').flatMap(e=>[e.getAttribute('data-path'),e.title,e.textContent]).map(clean).filter(Boolean))
    for(const key of candidates) add(byPath,key,r)
  }
  return {byAnchor,byPath}
}
export function viewed(r) {
  return all(r?.querySelector(header),'button,[role=button]').find(b=>
    b.getAttribute('aria-pressed')==='true' && name(b)==='Viewed' || b.getAttribute('aria-pressed')==='false' && name(b)==='Not Viewed')
}
export function observe(known) {
  const root=tree(),items=all(root,item),records=new Map(),folders=new Map(),unknown=[],iconsByPath=new Map()
  const {byAnchor,byPath}=index()
  for(const row of items) {
    const path=rowPath(row),own=sel=>all(row,sel).filter(e=>e.closest(item)===row)
    const icon=own('svg.octicon, .octicon')[0]
    const wrapper=own('[class*="leadingVisual"],[class*="LeadingVisual"],[data-component="TreeView.LeadingVisual"]')[0]??icon?.parentElement
    if(wrapper && wrapper!==row) iconsByPath.set(path,wrapper)
    if(row.hasAttribute('aria-expanded')) {folders.set(path,row);continue}
    const link=[...(row.matches('a')?[row]:[]),...own('a[href]')].find(a=>/^#diff-.+/.test(a.hash))
    const status=Object.entries(icons).find(([c])=>own('.octicon-'+c).length)?.[1]
    if(!path || !link || !status) {unknown.push(row);if(path) records.set(path,{row});continue}
    records.set(path,{row,status,region:byAnchor.get(link.hash.slice(1))})
  }
  for(const path of known) if(!records.has(path)) records.set(path,{region:byPath.get(path)})
  return {root,records,folders,unknown,iconsByPath}
}
export function capabilities(r) {
  const button=viewed(r),h=r?.querySelector(header)
  const owner=all(r,'tool-tip,[role=tooltip],[aria-label^="Owned by"]').map(t=>(t.getAttribute('aria-label')??t.textContent).trim()).find(t=>t.startsWith('Owned by'))
  const collapse=all(h,'button,[role=button]').find(b=>['Collapse file','Expand file'].includes(name(b))||b.querySelector('.octicon-chevron-down,.octicon-chevron-right'))
  const notice=all(r,'a[href*="customizing-how-changed-files-appear-on-github"]').some(a=>{
    const p=a.parentElement
    return !h?.contains(a) && p.textContent.trim().startsWith('Some generated files are not rendered by default') &&
      all(p.parentElement,'button').some(b=>/^load diff$/i.test(b.textContent.trim()))
  })
  return {button,collapse,notice,tooltip:owner?.match(/@[\w.-]+(?:\/[\w.-]+)?/g)}
}
export function locate(path) {return observe([path]).records.get(path)}
export const menu=()=>all(document,'[role=menu],[role=dialog],[role=listbox]').find(e=>name(e)==='Filter options')
export const trigger=()=>all(document,'button,[role=button]').find(e=>name(e)==='Filter options' && (e.style.anchorName || e.hasAttribute('popovertarget') || getComputedStyle(e).getPropertyValue('anchor-name').trim().match(/^(?!none$).+/)))
export function branches(repo) {
  let main
  const [owner,repository]=repo.toLowerCase().split('/')
  for(const script of all(document,'script[type="application/json"]')) {
    try {
      const scan=obj=>{
        if(!obj || typeof obj!=='object' || main)return
        if(typeof obj.defaultBranch==='string' && (typeof obj.nameWithOwner==='string'?obj.nameWithOwner.toLowerCase()===owner+'/'+repository:obj.name?.toLowerCase?.()===repository))main=obj.defaultBranch
        else Object.values(obj).forEach(scan)
      }
      scan(JSON.parse(script.textContent))
    }catch{}
  }
  const prefix='/'+repo+'/tree/'
  const link=all(document,'#partial-discussion-header a,.gh-header a,[data-testid*="pull-request-header"] a,#pull-request-header a').find(a=>a.pathname.slice(0,prefix.length).toLowerCase()===prefix.toLowerCase())
  let base
  try{if(link)base=decodeURIComponent(link.pathname.slice(prefix.length))}catch{}
  return {ref:main && base?base:main??'HEAD',nonDefault:!!(main && base && base!==main)}
}
export function mutationKind(m) {
  const el=m.target.nodeType===1?m.target:m.target.parentElement
  if(el?.closest('[data-ds-ui]'))return 0
  if(m.type==='attributes') {
    if(m.attributeName==='aria-pressed'||m.attributeName==='aria-expanded'||m.attributeName==='aria-label'||m.attributeName==='aria-labelledby')return 2
    return 0
  }
  const nodes=[...m.addedNodes,...m.removedNodes].filter(n=>n.nodeType===1 && !n.hasAttribute('data-ds-ui'))
  if(!nodes.length)return 0
  if(nodes.every(n=>name(n).startsWith('Loading ')))return -1
  const has=s=>nodes.some(n=>n.matches(s)||n.querySelector(s))
  if(has('[role=tree],[role=menu],[role=dialog]')||el.closest('[role=menu]'))return 2
  if(el.closest('[role=tree],'+header)||has(region+','+header+',tool-tip,a[href*="customizing-how-changed-files"]'))return 1
  return 0
}
