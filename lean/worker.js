const segments = s => typeof s === 'string' && !s.includes('\\') && s.split('/').every(p => p && p !== '.' && p !== '..')
async function read(url, search = false, raw = false) {
  const response = await fetch(url, {credentials:'include', signal:AbortSignal.timeout(20000),
    headers:search ? {Accept:'application/json','X-Requested-With':'XMLHttpRequest'} : {}})
  if (raw && response.status === 404) return null
  if (!response.ok) throw Error('Request failed')
  return search ? response.json() : response.text()
}
async function request({kind, repo, pull, ref, path}) {
  if (!segments(repo) || repo.split('/').length !== 2) throw Error('Invalid repository')
  const encoded = s => s.split('/').map(encodeURIComponent).join('/')
  if (kind === 'raw' && segments(ref) && segments(path))
    return read('https://raw.githubusercontent.com/'+encoded(repo)+'/'+encodeURIComponent(ref)+'/'+encoded(path), false, true)
  if (kind === 'head' && Number.isSafeInteger(pull) && pull > 0) {
    const html = await read('https://github.com/'+encoded(repo)+'/pull/'+pull+'/commits')
    const oid = html.match(/\b[a-f0-9]{40}\b/g)?.at(-1)
    if (oid) return oid
  }
  if (kind === 'search') {
    const files = {}
    for (let page=1;;page++) {
      const query = new URLSearchParams({type:'code',q:'repo:'+repo+' (path:/(^|\\/)(\\.gitattributes|CODEOWNERS)$/)',p:String(page)})
      const route = (await read('https://github.com/search?'+query,true)).payload?.blackbirdSearchRoute
      const count = route?.page_count ?? 1
      if (route?.logged_in !== true || !(route.errors == null || Array.isArray(route.errors) && !route.errors.length) ||
          !Number.isInteger(count) || count < 0 || count > 10 || !Array.isArray(route.results)) throw Error('Invalid listing')
      for (const item of route.results) {
        if (!segments(item.path) || typeof item.blob_sha !== 'string') throw Error('Invalid result')
        files[item.path] = {blob:item.blob_sha}
      }
      if (page >= count) return files
    }
  }
  throw Error('Invalid request')
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  request(message).then(value=>reply({value}),()=>reply({error:true}))
  return true
})
