import { execFileSync } from 'node:child_process'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const browser=process.argv[2]
if(browser!=='chrome' && browser!=='firefox')throw Error('Usage: node lean/package.mjs chrome|firefox')
const base=resolve('.output',browser+'-mv3'),out=resolve('.output','lean-'+browser)
const manifest=JSON.parse(await readFile(base+'/manifest.json','utf8'))
const {background,content_scripts,web_accessible_resources}=JSON.parse(await readFile('lean/manifest.json','utf8'))
Object.assign(manifest,{background:browser==='firefox'?{scripts:[background.service_worker],type:'module'}:background,
  content_scripts,web_accessible_resources})
const members=[background.service_worker,...content_scripts.flatMap(s=>[...s.js,...s.css]),...web_accessible_resources.flatMap(r=>r.resources)]
await rm(out,{recursive:true,force:true})
await mkdir(out,{recursive:true})
for(const file of members)await cp('lean/'+file,out+'/'+file)
for(const file of new Set(Object.values(manifest.icons??{}))){
  const target=resolve(out,file)
  await mkdir(resolve(target,'..'),{recursive:true})
  await cp(resolve(base,file),target)
}
await writeFile(out+'/manifest.json',JSON.stringify(manifest,null,2)+'\n')
if(browser==='firefox'){
  await rm(out+'.zip',{force:true})
  execFileSync('zip',['-qr',out+'.zip','.'],{cwd:out})
}
