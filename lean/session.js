import {classifier,project,facets,restoreSelection,storeSelection} from './policy.js'
import {observe,capabilities,locate,viewed,mutationKind,menu} from './page.js'
import {presentation,notices} from './ui.js'
import {metadata} from './metadata.js'
const extension=globalThis.browser??chrome
const defaultsKey='diffseek:filter-defaults',memory=new Map(),settledReviews=new Set()
const list=v=>Array.isArray(v)?v.filter(x=>typeof x==='string'):[]
const implicit={hidden:['viewed','generated'],viewed:['generated']}
const initial=hidden=>Object.fromEntries(hidden.map(k=>[k,['true']]))
function open(repo,pull,key){
  const controller=new AbortController(),{signal}=controller,alive=()=>!signal.aborted && !!extension.runtime?.id
  const catalog=new Map(),attempts=new Set(),versions=new Map(),notice=notices(signal)
  let frame,task,timer,implicitSettings=implicit,excluded={},saved=false,prefsReady=false,queue=Promise.resolve(),autoBatch=false,autoNotice,autoFailed=false
  let settled=settledReviews.has(key),metadataReady=false,compile=classifier({}),bodyKey='{}',labelVersion=0,buttons=new Map()
  let obs,plan,writing=Promise.resolve()
  const storageKey='diffseek:filters:'+key
  let restored=memory.get(key)
  for(const candidate of [storageKey,'diffseek:filters:'+repo+'/pull/'+pull]){
    if(restored)break
    try{restored=restoreSelection(JSON.parse(sessionStorage.getItem(candidate)))}catch{}
  }
  function save(){
    saved=true;memory.set(key,excluded)
    try{const json=storeSelection(excluded);if(sessionStorage.getItem(storageKey)!==json)sessionStorage.setItem(storageKey,json)}catch{}
  }
  function settings(next){
    implicitSettings=next
    writing=writing.then(()=>extension.storage.local.set({[defaultsKey]:next})).catch(()=>{})
  }
  function replace(k,values){
    excluded={...excluded};if(values.length)excluded[k]=values;else delete excluded[k]
    save();schedule(2)
  }
  function toggle(k,v){
    const vals=excluded[k]??[],off=vals.includes(v),hidden=implicitSettings.hidden
    if(['viewed','generated'].includes(k) && off){
      const always=hidden.includes(k)
      settings({...implicitSettings,hidden:always?hidden.filter(x=>x!==k):[...hidden,k]})
      replace(k,always?[]:['true']);notice(always?'Showing files.':'Files always hidden.')
    }else{
      replace(k,off?vals.filter(x=>x!==v):[...vals,v]);notice(off?'Showing files.':'Files hidden.')
    }
  }
  function reset(){excluded=initial(implicitSettings.hidden);save();schedule(2);notice('Filters reset.')}
  const ui=presentation({toggle,reset,only:(k,v,values)=>replace(k,values.filter(x=>x!==v)),all:k=>replace(k,[]),command,
    auto(){const on=!implicitSettings.viewed.includes('generated');settings({...implicitSettings,viewed:on?['generated']:[]});attempts.clear();autoFailed=false
      if(!on){autoNotice?.remove();autoNotice=null}notice(on?'Auto-view enabled.':'Auto-view disabled.');schedule(2)}})
  function schedule(priority=1){
    if(!alive()||task!=null)return
    if(priority===2){cancelAnimationFrame(frame);frame=null;task=setTimeout(()=>{task=null;render()},0)}
    else if(frame==null)frame=requestAnimationFrame(()=>{frame=null;render()})
  }
  function quiet(){clearTimeout(timer);timer=setTimeout(()=>{if(alive())meta.quiet()},3000)}
  const meta=metadata(repo,pull,alive,(files,done)=>{
    const signature=JSON.stringify(files),changed=signature!==bodyKey,first=done && !metadataReady
    if(changed){compile=classifier(files);bodyKey=signature;labelVersion++}
    if(done){settled=true;metadataReady=true;settledReviews.add(key)}
    if(first || changed && (menu()||Object.keys(excluded).length||implicitSettings.viewed.length))schedule()
  })
  function confirm(path,desired,version){
    const current=()=>viewed(locate(path)?.region)
    const b=current()
    if(!b)return Promise.resolve(false)
    const matches=b=>b?.getAttribute('aria-pressed')===String(desired)
    if(matches(b))return Promise.resolve(true)
    return new Promise(resolve=>{
      const end=result=>{observer.disconnect();clearTimeout(timeout);signal.removeEventListener('abort',cancel);resolve(result)}
      const check=()=>{if(!alive() || versions.get(path)!==version)end(null);else if(matches(current()))end(true)}
      const cancel=()=>end(null),observer=new MutationObserver(check),timeout=setTimeout(()=>end(false),1500)
      signal.addEventListener('abort',cancel,{once:true})
      observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-pressed']})
      try{b.click();check()}catch{end(false)}
    })
  }
  function command(a,kind){
    const auto=kind==='auto',single=kind==='file',subject=kind==='folder'?'visible folder files':auto?'generated files':'category files'
    const entries=a.paths.map(p=>[p,versions.get(p)])
    const msg=single?null:auto && autoNotice?autoNotice:notice((a.set?'Marking ':'Unmarking ')+subject+'…',true)
    if(auto)autoNotice=msg
    queue=queue.then(async()=>{
      await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)))
      let failures=false,completed=false,skipped=false
      for(const [p,version] of entries){
        if(!alive())return
        if(versions.get(p)!==version){skipped=true;continue}
        const ok=await confirm(p,a.set,version)
        if(ok!==null)completed=true;else skipped=true
        if(ok===false)failures=true
      }
      if(!alive())return
      if(auto){autoBatch=false;autoFailed||=failures;if(!completed){autoNotice?.remove();autoNotice=null}}
      else if(!completed)msg?.remove()
      else notice(failures?'Some Viewed controls did not update. Check GitHub and try again.':skipped?'Viewed controls updated; your later changes were kept.':'GitHub’s Viewed controls updated.',false,msg)
      schedule(2)
    })
  }
  function render(){
    if(!alive())return
    obs=observe(catalog.keys());buttons=new Map()
    const ordered=[]
    for(const [path,r] of obs.records){
      if(!catalog.has(path) && !r.status)continue
      const c=capabilities(r.region),f=catalog.get(path)??{path,viewed:false}
      f.status=r.status??f.status;f.tooltip=c.tooltip??f.tooltip;f.notice||=c.notice
      f.markable=!!c.button
      if(c.button){buttons.set(c.button,path);f.viewed=c.button.getAttribute('aria-pressed')==='true'}
      const signature=JSON.stringify([labelVersion,f.status,f.tooltip,f.notice])
      if(signature!==f.signature){f.labels=compile(f);f.signature=signature}
      catalog.set(path,f);ordered.push(f)
    }
    meta.paths(new Map(ordered.map(f=>[f.path,f.status])))
    if(!prefsReady)return
    plan=project(ordered,excluded,new Set([...obs.records].filter(([,r])=>r.row && !r.region).map(([path])=>path)))
    const auto=implicitSettings.viewed.includes('generated')
    const generated=ordered.filter(f=>f.labels.generated.length && !f.viewed && !attempts.has(f.path))
    const paths=generated.filter(f=>f.markable).map(f=>f.path)
    if(auto && metadataReady && !autoBatch && paths.length){
      autoBatch=true;paths.forEach(p=>attempts.add(p));command({set:true,paths},'auto')
    }else if(autoNotice && !autoBatch && metadataReady && !generated.length){
      notice(autoFailed?'Auto-view failed. Try again.':'Generated files marked viewed.',false,autoNotice);autoNotice=null;autoFailed=false
    }
    const active=Object.keys(excluded).length>0
    const baseline=initial(implicitSettings.hidden)
    const scoped=facets.some(k=>JSON.stringify(excluded[k]??[])!==JSON.stringify(baseline[k]??[]))
    ui.page(obs,plan);ui.render(obs,plan,{auto,settled,excluded,active,scoped,saved,hidden:implicitSettings.hidden,busy:autoBatch})
  }
  const mo=new MutationObserver(ms=>{
    let level=0,native=false
    for(const m of ms){
      if(m.target.closest?.('[data-ds-ui],[data-ds-circle]') && m.type==='attributes')continue
      const kind=mutationKind(m);native||=kind!==0;level=Math.max(level,kind)
    }
    if(native)quiet()
    if(level && !autoBatch)schedule(level)
  })
  mo.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-label','aria-labelledby','aria-pressed','aria-expanded']})
  function input(e){
    if(e.target.closest?.('[data-ds-ui]'))return
    if(e.isTrusted && e.type==='click'){
      const b=e.target.closest?.('button,[role=button]'),path=buttons.get(b)
      if(path)versions.set(path,(versions.get(path)??0)+1)
    }
    if(!autoBatch)schedule(2)
  }
  for(const type of ['click','keydown'])document.addEventListener(type,input,{capture:true,signal})
  extension.storage.local.get(defaultsKey).then(data=>{
    const raw=data[defaultsKey]
    if(raw!==undefined)implicitSettings={hidden:list(raw?.hidden).filter(x=>['generated','viewed'].includes(x)),
      viewed:list(raw?.viewed).includes('generated')||list(raw?.hidden).some(x=>/generated.*(?:read|view)/i.test(x))?['generated']:[]}
  }).catch(()=>{implicitSettings={hidden:[],viewed:[]}}).finally(()=>{
    if(!alive())return
    excluded=restored??initial(implicitSettings.hidden);saved=!!restored;prefsReady=true;schedule(2)
  })
  quiet();schedule(2)
  return ()=>{controller.abort();mo.disconnect();clearTimeout(timer);clearTimeout(task);cancelAnimationFrame(frame);ui.stop()}
}
let active,stop,pathname
function route(){
  pathname=location.pathname
  const valid=extension.runtime?.id
  const match=valid && /^\/([^/]+\/[^/]+)\/pull\/(\d+)\/(changes|files)\/?$/.exec(pathname)
  const key=match && match[3]==='changes'?match[1]+'#'+Number(match[2]):null
  if(active!==key){stop?.();active=key;stop=key?open(match[1],Number(match[2]),key):null}
  if(match && match[3]==='files' && new URLSearchParams(location.search).get('new_files_changed')!=='true' &&
    document.querySelector('meta[name="user-login"]')?.content!=='')
    location.replace('/'+match[1]+'/pull/'+match[2]+'/changes?new_files_changed=true'+location.hash)
  if(!valid){clearInterval(heartbeat);window.removeEventListener('popstate',route);document.removeEventListener('turbo:load',route);window.navigation?.removeEventListener('currententrychange',route)}
}
const heartbeat=setInterval(()=>{if(!extension.runtime?.id || pathname!==location.pathname)route()},1000)
window.addEventListener('popstate',route);document.addEventListener('turbo:load',route);window.navigation?.addEventListener('currententrychange',route);route()
