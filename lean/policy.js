export const ownersFiles = ['.github/CODEOWNERS','CODEOWNERS','docs/CODEOWNERS']
export const facets = ['viewed','generated','owner','group','format','status']
const savedFacets = {owner:'owners',group:'groups',format:'languages',status:'statuses'}
export function restoreSelection(raw) {
  if(!raw || typeof raw!=='object' || Array.isArray(raw))return null
  return Object.fromEntries(facets.flatMap(k=>{
    const values=raw[savedFacets[k]??k]??raw[k]
    const strings=Array.isArray(values)?[...new Set(values.filter(x=>typeof x==='string'))]:[]
    return strings.length?[[k,strings]]:[]
  }))
}
export function storeSelection(excluded) {
  return JSON.stringify(Object.fromEntries(Object.entries(excluded).map(([k,v])=>[savedFacets[k]??k,v])))
}
export const fallback = {owner:'Unmapped',group:'No groups',format:'No extension'}
export const attrs = p => /(^|\/)\.gitattributes$/.test(p)
export const ancestor = (dir,path) => !dir || path.startsWith(dir+'/')
export const dirname = p => p.slice(0,Math.max(0,p.lastIndexOf('/')))
function pattern(source,owner=false) {
  const directory = source.endsWith('/')
  const anchored = source.startsWith('/') || source.replace(/\/$/,'').includes('/')
  const body = source.replace(/^\/|\/$/g,'')
  const glob = body.replace(/\*\*\/|\*\*|\*|\?|[^*?]/g,t => ({'**/':'(?:.*/)?','**':'.*','*':'[^/]*','?':'[^/]'}[t] ?? t.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')))
  return new RegExp((anchored?'^':'(?:^|/)')+glob+(owner && (directory || body.includes('/') && !/[*?]/.test(body.split('/').at(-1)))?'(?:/.*)?':'')+'$')
}
const bundled = []
function rules(patterns,values,dirs='') {
  for (const p of [...patterns.split(' '),...dirs.split(' ').filter(Boolean).map(d=>'**/'+d+'/**')].filter(Boolean))
    bundled.push([pattern(p),values])
}
for (const [name,ext] of Object.entries({TypeScript:'ts tsx',JavaScript:'js jsx mjs cjs','C/C++':'c cc cpp h hpp',Kotlin:'kt kts',CSS:'css scss'}))
  rules(ext.split(' ').map(x=>'*.'+x).join(' '),{ 'linguist-language':name })
rules('docs/** *.md *.mdx',{group:'Docs'})
rules('.github/** *.config.* tsconfig*.json .eslintrc.* package.json pyproject.toml requirements*.txt go.mod Cargo.toml pom.xml *.gradle *.gradle.kts composer.json Gemfile pubspec.yaml *.csproj *.sln CMakeLists.txt Makefile',{group:'Config'},'config')
rules('*.test.* *.spec.* *.e2e.* *_test.go test_*.py *_test.py',{group:'Tests'},'test tests spec __tests__ e2e androidTest *Tests')
rules('*.snap',{group:null,'linguist-generated':true},'__snapshots__')
rules('*.min.js *.min.css package-lock.json yarn.lock pnpm-lock.yaml poetry.lock composer.lock Gemfile.lock Cargo.lock go.sum pubspec.lock *.g.dart *.freezed.dart',{'linguist-generated':true},'node_modules vendor dist coverage generated __generated__ target third_party .next')
export function classifier(files) {
  const lines = s => (s??'').split(/\r?\n/).map(x=>x.trim()).filter(x=>x && !x.startsWith('#'))
  const owners = []
  for (const line of lines(files[ownersFiles.find(p=>typeof files[p]==='string')])) {
    const [p,...rest]=line.split(/\s+/)
    if (/^!|^\\#/.test(p) || p.includes('[') || p.includes(']')) continue
    const end=rest.findIndex(t=>t.startsWith('#'))
    owners.push([pattern(p,true),rest.slice(0,end<0?undefined:end)])
  }
  const attributes=[]
  let custom=false
  for (const p of Object.keys(files).filter(attrs).sort((a,b)=>a.length-b.length)) {
    for (const line of lines(files[p])) {
      const [pat,...tokens]=(line.match(/(?:\\.|"(?:\\.|[^"\\])*"|[^\s"\\])+/g)??[]).map(t=>t.replace(/\\(.)|"/g,(_,c)=>c??''))
      if (!pat || /^!|^\[attr\]/.test(pat)) continue
      const values={}
      for (const token of tokens) {
        const m=/^([-!]?)(group|linguist-language|linguist-generated)(?:=(.*))?$/.exec(token)
        if (!m) continue
        values[m[2]]=m[1]?null:m[3]??true
        if (m[2]!=='linguist-generated') custom=true
      }
      attributes.push([pattern(pat),values,dirname(p)])
    }
  }
  const all=custom?attributes:[...bundled,...attributes]
  return ({path,tooltip=[],notice,status})=>{
    const values={}
    for (const [regexp,v,dir] of all) if (ancestor(dir,path) && regexp.test(dir?path.slice(dir.length+1):path)) Object.assign(values,v)
    const name=path.split('/').at(-1), dot=name.lastIndexOf('.')
    const lang=typeof values['linguist-language']==='string' && values['linguist-language']
    const found=owners.findLast(([r])=>r.test(path))?.[1]??tooltip
    return {owner:found.length?[...new Set(found)]:[fallback.owner],group:[typeof values.group==='string' && values.group || fallback.group],
      format:[lang || (dot>0 && name.slice(dot+1).toLowerCase()) || fallback.format], language:!!lang,
      generated:String(values['linguist-generated']).toLowerCase()==='true'||notice?['true']:[],status:status?[status]:[]}
  }
}
export function project(files,excluded,unavailable=new Set()) {
  const rows=Object.fromEntries(facets.map(k=>[k,new Map()]))
  const scope=()=>({total:0,visible:0,read:[],unread:[]})
  const entry=(map,k)=>{if(!map.has(k)) map.set(k,scope());return map.get(k)}
  const visible=new Set(), folders=new Map(),individual=new Map()
  for (const f of files) {
    const labels={...f.labels,viewed:f.viewed?['true']:[]}
    const pass=k=>!labels[k].length || labels[k].some(v=>!excluded[k]?.includes(v))
    const eligible=facets.every(k=>k==='viewed'||pass(k)),show=unavailable.has(f.path) || eligible && pass('viewed')
    if(show) visible.add(f.path)
    function count(row,mark) {
      row.total++; if(show) row.visible++
      if(mark && f.markable) row[f.viewed?'read':'unread'].push(f.path)
    }
    for(const k of facets) for(const v of labels[k]) {
      const row=entry(rows[k],v);count(row,true)
      if(k==='format' && f.labels.language) row.language=true
    }
    count(entry(individual,f.path),eligible)
    for(let dir=dirname(f.path);dir;dir=dirname(dir)) count(entry(folders,dir),eligible)
  }
  for(const k of facets) if(!['generated','viewed'].includes(k)) for(const v of excluded[k]??[]) entry(rows[k],v)
  entry(rows.viewed,'true')
  return {visible,rows,folders,individual}
}
