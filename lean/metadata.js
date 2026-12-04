import {attrs,ancestor,dirname,ownersFiles} from './policy.js'
import {branches} from './page.js'
const extension=globalThis.browser??chrome
const day=86400000
async function rpc(message){
  let timer
  try{return await Promise.race([extension.runtime.sendMessage(message).then(r=>{if(!r||r.error)throw Error();return r.value}),
    new Promise((_,reject)=>{timer=setTimeout(reject,20000)})])}finally{clearTimeout(timer)}
}
export function metadata(repo,pull,alive,update){
  const {ref,nonDefault}=branches(repo),key='diffseek:metadata:'+repo+(nonDefault?'@'+ref:'')
  const call=(kind,args)=>rpc({kind,repo,...args}),raw=(ref,path)=>call('raw',{ref,path})
  let record={version:4,files:{},pulls:[],overlays:{}},paths=new Map(),serial,revision=0,quiet=false,ready=false
  function publish(settled=false){
    if(!alive())return
    const files=Object.fromEntries(Object.entries(record.files).filter(([,v])=>typeof v.text==='string').map(([k,v])=>[k,v.text]))
    Object.assign(files,record.overlays[pull]?.files)
    update(files,settled)
  }
  async function refresh(due){
    const now=Date.now(),old=record.overlays[pull],changes=[...paths].filter(([p])=>attrs(p)||ownersFiles.includes(p))
    const missing=changes.some(([p])=>!Object.hasOwn(old?.files??{},p))
    const needsHead=changes.length>0 && (!old||missing||due && now-(old.refreshedAt??0)>=2*day)
    let failed=false,dirty=false,listingChanged=false
    const head=needsHead?call('head',{pull}).catch(()=>{failed=true;return null}):Promise.resolve(old?.oid)
    let files={...record.files},stamp=record.refreshedAt
    const probe=async()=>{
      const pairs=await Promise.all(['.gitattributes',...ownersFiles].map(async p=>[p,await raw(ref,p)]))
      return Object.fromEntries(pairs.filter(([,v])=>v!==null).map(([p,text])=>[p,{blob:null,text}]))
    }
    if(!stamp || due && now-stamp>=7*day)try{
      const listing=nonDefault?await probe():await call('search',{})
      files=Object.fromEntries(Object.entries(listing).map(([p,v])=>[p,v.blob && files[p]?.blob===v.blob?files[p]:{...v,text:files[p]?.text,stale:typeof files[p]?.text==='string'}]))
      listingChanged=true
    }catch{
      failed=true
      if(!stamp && !nonDefault)try{files=await probe();dirty=true}catch{}
    }
    const oid=await head
    let overlay=old
    if(oid && needsHead)try{
      const bodies=oid===old?.oid?{...old.files}:{}
      await Promise.all(changes.map(async ([p,status])=>{
        if(status==='deleted')bodies[p]=null
        else if(!Object.hasOwn(bodies,p)){
          const text=await raw(oid,p)
          if(text===null)throw Error('Changed file not available')
          bodies[p]=text
        }
      }))
      overlay={oid,files:bodies,refreshedAt:missing && !due && oid===old?.oid?old.refreshedAt:now};dirty=true
    }catch{failed=true}
    const over=overlay?.files??{}
    const chosen=ownersFiles.find(p=>Object.hasOwn(over,p)?over[p]!==null:files[p])
    await Promise.all(Object.entries(files).map(async ([p,v])=>{
      if(v.text!==undefined && !v.stale || Object.hasOwn(over,p) || p!==chosen && !(attrs(p)&&[...paths.keys()].some(path=>ancestor(dirname(p),path))))return
      try{
        const text=await raw(ref,p)
        // A 404 conflicting with the fresh listing may be transient.
        if(text===null && v.blob)throw Error('Listed file not available')
        files[p]={blob:v.blob,text};dirty=true
      }catch{failed=true}
    }))
    if(listingChanged && !failed){stamp=now;dirty=true}
    if(listingChanged && failed)files=record.files
    if(!alive())return
    if(dirty){
      record={version:4,files,refreshedAt:stamp,pulls:[...new Set([...record.pulls,pull])],overlays:{...record.overlays,...(overlay?{[pull]:overlay}:{})}}
      publish()
      try{await extension.storage.local.set({[key]:record});if(alive())await extension.storage.local.remove('diffseek:metadata:prs')}catch{}
    }
    if(failed)throw Error()
  }
  function run(){
    if(!ready||serial||!alive())return
    serial=(async()=>{
      do{
        const rev=revision,due=quiet;quiet=false
        try{await refresh(due)}catch{if(alive())try{await refresh(due)}catch{}}
        if(!alive())break
        publish(true)
        if(rev===revision && !quiet)break
      }while(alive())
    })().finally(()=>{serial=null})
  }
  extension.storage.local.get(key).then(data=>{
    const c=data[key]
    if([3,4].includes(c?.version)&&c.files && c.overlays){
      record={...c,pulls:c.pulls??[]}
      if(c.version===3)for(const o of Object.values(record.overlays))o.refreshedAt??=record.refreshedAt
      publish()
    }
  }).catch(()=>{}).finally(()=>{ready=true;run()})
  return {paths(next){if([...next].some(([p,s])=>paths.get(p)!==s)){paths=next;revision++;run()}},quiet(){quiet=true;run()}}
}
