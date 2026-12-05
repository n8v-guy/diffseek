import test from 'node:test'
import assert from 'node:assert/strict'
import {classifier,project} from '../policy.js'

test('owner precedence, nested attributes and independent generated notices',()=>{
  const classify=classifier({
    CODEOWNERS:'* @ignored',
    '.github/CODEOWNERS':'* @org/a @org/b # shared\n/docs/\nsrc/fixed @fixed',
    '.gitattributes':'**/*.ts group=Source linguist-language=Script\n"my file" "group=With spaces"',
    'src/.gitattributes':'*.ts !group -linguist-language'
  })
  assert.deepEqual(classify({path:'src/main.ts'}).owner,['@org/a','@org/b'])
  assert.deepEqual(classify({path:'src/main.ts'}).format,['ts'])
  assert.deepEqual(classify({path:'docs/help.md',tooltip:['@wrong']}).owner,['Unmapped'])
  assert.deepEqual(classify({path:'src/fixed/a'}).owner,['@fixed'])
  assert.deepEqual(classify({path:'my file'}).group,['With spaces'])
  assert.deepEqual(classify({path:'vendor/x',notice:true}).generated,['true'])
})
test('category actions ignore filters and folder actions ignore only Viewed',()=>{
  const classify=classifier({CODEOWNERS:'* @org/a @org/b\nprivate.* @org/a'})
  const files=['src/one.ts','src/private.ts','src/two.ts','src/no.ts'].map((path,i)=>({
    path,labels:classify({path}),viewed:i===0,markable:i!==3
  }))
  const plan=project(files,{owner:['@org/a'],viewed:['true']})
  assert.deepEqual([...plan.visible],['src/two.ts','src/no.ts'])
  assert.deepEqual(plan.rows.format.get('TypeScript').unread,['src/private.ts','src/two.ts'])
  assert.deepEqual(plan.folders.get('src').read,['src/one.ts'])
  assert.deepEqual(plan.folders.get('src').unread,['src/two.ts'])
  assert.deepEqual(plan.individual.get('src/private.ts').unread,[])
})
test('bundled precedence and extension fallbacks',()=>{
  const classify=classifier({})
  for(const [path,group,format,generated] of [
    ['docs/unit.test.ts','Tests','TypeScript',false],
    ['pkg/__snapshots__/view.snap','No groups','snap',true],
    ['pkg/config/.env','Config','No extension',false],
    ['dist/a.CSS','No groups','css',true]
  ]){
    const l=classify({path})
    assert.deepEqual([l.group[0],l.format[0],!!l.generated.length],[group,format,generated])
  }
})
