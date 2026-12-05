import {facets,fallback} from './policy.js'
import {menu,trigger,name} from './page.js'
const hidden='data-diffseek-filtered-out'
function attr(el,k,v){if(v==null){if(el.hasAttribute(k))el.removeAttribute(k)}else if(el.getAttribute(k)!==String(v))el.setAttribute(k,v)}
function text(el,v){if(el.textContent!==v)el.textContent=v}
function node(tag,cls){const e=document.createElement(tag);e.className=cls;return e}
function owned(tag,cls){const e=node(tag,cls);e.dataset.dsUi='';return e}
function button(label,fn){const b=node('button','');b.type='button';b.onclick=e=>{e.preventDefault();e.stopPropagation();fn()};text(b,label);return b}
function action(scope,single=false){
  if(!scope || !scope.read.length && !scope.unread.length)return null
  const set=!!scope.unread.length,state=set?(scope.read.length?'mixed':'false'):'true'
  return {set,state,paths:set?scope.unread:scope.read,label:single?(set?'Mark viewed':'Unmark'):(set?(scope.read.length?'Mark the rest viewed':'Mark all viewed'):'Unmark all')}
}
export function presentation(events){
  let concealed=new Set(),circleMap=new Map(),native=new Set(),cleared=new WeakSet(),panel,host,signature,controls=[],anchor,edge
  function clearMenu(){panel?.remove();for(const e of native)e.removeAttribute('data-ds-native');native.clear();panel=host=null;signature=null}
  function icons(e){
    const target=e.target.closest('[data-ds-circle]')
    if(!target || !circleMap.has(target) || e.type==='keydown' && !['Enter',' '].includes(e.key))return
    e.preventDefault();e.stopImmediatePropagation()
    const {a,kind}=circleMap.get(target);events.command(a,kind)
  }
  document.addEventListener('click',icons,true);document.addEventListener('keydown',icons,true)
  const originals=new Map()
  function restore(e){for(const [k,v] of originals.get(e)??[])attr(e,k,v);originals.delete(e)}
  function paintCircle(e,a,kind){
    const values={'data-ds-circle':a.state,'aria-pressed':a.state,'aria-label':a.label,title:a.label,role:'button',tabindex:'0'}
    if(!originals.has(e))originals.set(e,Object.keys(values).map(k=>[k,e.getAttribute(k)]))
    for(const [k,v] of Object.entries(values))attr(e,k,v)
    return {a,kind}
  }
  function page(obs,plan){
    const next=new Set(),iconsNext=new Map(),keep=new Set()
    for(const [p,f] of obs.records){
      if(obs.root && f.region && !plan.visible.has(p) && (f.row || concealed.has(f.region))){
        next.add(f.region);if(f.row)next.add(f.row)
      }
      if(f.row && !next.has(f.row))keep.add(p)
      const a=action(plan.individual.get(p),true),e=obs.iconsByPath.get(p)
      if(a && e)iconsNext.set(e,paintCircle(e,a,'file'))
    }
    for(const [p,r] of obs.folders){
      const kids=[...obs.records.keys()].filter(path=>path.startsWith(p+'/'))
      if(kids.length && !kids.some(k=>keep.has(k)||plan.visible.has(k)||!obs.records.get(k).region) && !obs.unknown.some(u=>r.contains(u)))next.add(r)
      const a=action(plan.folders.get(p)),e=obs.iconsByPath.get(p)
      if(a && e)iconsNext.set(e,paintCircle(e,{...a,label:a.set?'Mark filtered folder':'Unmark filtered folder'},'folder'))
    }
    for(const e of concealed)if(!next.has(e))attr(e,hidden,null)
    for(const e of next)attr(e,hidden,'')
    for(const e of circleMap.keys())if(!iconsNext.has(e))restore(e)
    concealed=next;circleMap=iconsNext
  }
  function toolbar(active,open,create){
    if(!anchor?.isConnected || name(anchor)!=='Filter options')anchor=trigger()
    if(anchor && (create||edge) && edge?.previousElementSibling!==anchor){
      edge?.remove();edge=owned('button','ds-edge');edge.type='button';edge.title='Reset filters';edge.setAttribute('aria-label','Reset filters');edge.textContent='↺';edge.onclick=events.reset;anchor.after(edge)
    }
    if(edge)edge.hidden=!anchor || !active || open || anchor.getAttribute('aria-expanded')==='true'
  }
  function render(obs,plan,s){
    const current=menu(),closed=host && host!==current
    toolbar(s.scoped && !!obs.root,!!current,closed || s.saved)
    if(host!==current)clearMenu()
    if(!current)return
    const clear=[...current.querySelectorAll('button,[role=menuitem]')].find(b=>name(b)==='Clear filters'||b.textContent.trim()==='Clear filters')
    if(clear){if(!cleared.has(clear)){cleared.add(clear);clear.click()}return}
    host=current
    for(const e of current.children)if(e!==panel && !e.hasAttribute('data-ds-native')){attr(e,'data-ds-native','');native.add(e)}
    const specs=[]
    const add=(type,key,label,fn,extra={})=>specs.push({type,key,label,fn,...extra})
    add('reset','reset','↺',()=>{panel.querySelector('.ds-filter')?.focus();events.reset()},{disabled:!s.scoped,title:'Reset filters'})
    if(!obs.root && s.active)add('heading','unavailable','File tree unavailable')
    const groups={owner:'Owners',group:'Groups',format:'Formats',status:'Change status'}
    for(const k of facets){
      const entries=[...plan.rows[k]]
      if(!entries.length || entries.length===1 && entries[0][0]===fallback[k])continue
      entries.sort(([a,x],[b,y])=>Number(a===fallback[k])-Number(b===fallback[k]) || Number(!!y.language)-Number(!!x.language) || a.toLowerCase().localeCompare(b.toLowerCase()) || (a<b?-1:a>b?1:0))
      const mapped=entries.map(([v])=>v).filter(v=>v!==fallback.owner),prefix=mapped[0]?.match(/^@[^/]+\//)?.[0]
      if(groups[k]){
        add('heading',k,groups[k])
        if(s.excluded[k]?.length)add('shortcut',k+'-all','all',()=>events.all(k))
      }
      for(const [v,row] of entries){
        const id=JSON.stringify([k,v]),remember=!groups[k],off=s.excluded[k]?.includes(v),always=off && s.hidden.includes(k)
        const title=remember?['Show now → Hide now','Hide now → Always hide','Always hide → Show now'][off?(always?2:1):0]:null
        const label=k==='viewed'?'Viewed files':k==='generated'?'Generated files':k==='owner'?(v===fallback.owner?'No owner':prefix && mapped.length>=2 && mapped.every(x=>x.startsWith(prefix))?v.slice(prefix.length):v):k==='status'?v.charAt(0).toUpperCase()+v.slice(1):v
        const disabled=k==='generated' && s.busy
        add('filter',id,(always?'−':off?'　':'✓')+' '+label,()=>events.toggle(k,v),{pressed:!off,title:title && label+' · '+title,disabled})
        if(groups[k] && entries.length>1)add('shortcut',id+'only','only',()=>events.only(k,v,entries.map(x=>x[0])),{pressed:!off && entries.every(([x])=>x===v || s.excluded[k]?.includes(x))})
        const a=action(row),count=s.settled?row.visible+'/'+row.total:'…'
        add('count',id+'count',count)
        if(a)add('action',id+'action','',()=>events.command(a,'category'),{title:(a.set?'Mark ':'Unmark ')+label+' (includes hidden files)',pressed:a.state,disabled})
        if(k==='generated')add('switch','auto','Auto-view generated files',events.auto,{pressed:s.auto,disabled})
      }
    }
    const structure=JSON.stringify(specs.map(x=>[x.key,x.type]))
    if(signature!==structure){
      const focused=document.activeElement?.dataset.dsKey
      panel??=owned('div','ds-menu');current.append(panel);panel.replaceChildren()
      let row=panel
      controls=specs.map((spec,i)=>{
        if(['heading','filter','switch','reset'].includes(spec.type)){row=node('div','ds-line');panel.append(row)}
        const el=spec.fn?button('',()=>controls[i].fn()):node('span','')
        el.dataset.dsKey=spec.key;el.className='ds-'+spec.type;row.append(el);return {el}
      })
      panel.onkeydown=e=>{
        const buttons=[...panel.querySelectorAll('button:enabled')],i=buttons.indexOf(document.activeElement)
        const idx={Home:0,End:buttons.length-1,ArrowDown:(i+1)%buttons.length,ArrowUp:(i-1+buttons.length)%buttons.length}[e.key]
        if(idx!==undefined){e.preventDefault();e.stopPropagation();buttons[idx]?.focus()}
      }
      signature=structure
      controls.find(c=>c.el.dataset.dsKey===focused)?.el.focus()
    }
    specs.forEach((x,i)=>{
      const c=controls[i];c.fn=x.fn;text(c.el,x.label);attr(c.el,'disabled',x.disabled?'':null);attr(c.el,'aria-pressed',x.pressed)
      attr(c.el,'title',x.title);attr(c.el,'aria-label',x.title)
    })
  }
  return {page,render,stop(){clearMenu();edge?.remove();for(const e of concealed)attr(e,hidden,null);for(const e of circleMap.keys())restore(e)
    document.removeEventListener('click',icons,true);document.removeEventListener('keydown',icons,true)}}
}
export function notices(signal){
  const root=owned('div','ds-notices');root.setAttribute('aria-live','polite');document.body.append(root)
  const finished=new Map()
  for(const type of ['click','keydown','wheel'])document.addEventListener(type,()=>{for(const [e,time] of finished)if(Date.now()-time>=5000){e.remove();finished.delete(e)}},{capture:true,signal})
  signal.addEventListener('abort',()=>root.remove())
  return (message,progress=false,el)=>{
    for(const old of finished.keys())old.remove()
    finished.clear()
    el??=node('div','ds-notice')
    if(!el.parentNode)root.append(el)
    el.onclick=()=>{el.remove();finished.delete(el)}
    text(el,message)
    if(!progress)finished.set(el,Date.now())
    return el
  }
}
