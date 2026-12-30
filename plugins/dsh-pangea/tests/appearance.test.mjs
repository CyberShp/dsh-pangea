import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {test} from 'node:test'
import {runInNewContext} from 'node:vm'
const source=(await Promise.all(['motion','wait-feedback','appearance'].map(file=>
  readFile(new URL('../src/'+file+'.js',import.meta.url),'utf8')))).join('\n')

function storage() {
  const data=new Map()
  return {getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)}
}
function launch({localStorage=storage(),sessionStorage=storage(),display,system=false}={}) {
  const media=Object.assign(new EventTarget(),{matches:system})
  const style=new Map(),dataset={},documentElement={dataset,style:{
    setProperty:(key,value)=>style.set(key,value),removeProperty:key=>style.delete(key)}}
  const document={documentElement}
  const win=Object.assign(new EventTarget(),{document,CustomEvent})
  document.defaultView=win
  const api=runInNewContext(source+'\n;({store:motionStore,currentPreset,motionDuration})',{
    window:win,document,localStorage,sessionStorage,__PANGEA_DISPLAY__:display,matchMedia:()=>media
  })
  const unmount=api.store.mount(document)
  return {...api,style,dataset,unmount,win,system:value=>{media.matches=value;media.dispatchEvent(new Event('change'))}}
}

test('web origins keep the old wait shape and quiet choice, never untrusted CSS values',()=>{
  const localStorage=storage()
  localStorage.setItem('pangea:wait-shape','moon')
  localStorage.setItem('pangea:reduce-motion','1')
  localStorage.setItem('pangea:appearance-v1','{"background":"url(x)","speed":"constructor","hover":"__proto__","follow":1}')
  const {store,style,dataset,unmount,currentPreset}=launch({localStorage})
  assert.equal(dataset.pangeaShape,'moon')
  assert.equal(currentPreset(store.read()),'static')
  assert.equal(style.get('--pangea-motion-slow'),'0ms')
  store.change({},false)
  assert.equal(currentPreset(store.read()),'standard')
  store.change({shape:'ripple',follow:'manual',speed:'brisk'})
  assert.equal(style.get('--pangea-motion-slow'),'258ms')
  assert.equal(localStorage.getItem('pangea:wait-shape'),'ripple')
  unmount()
  assert.equal(style.size,0)
  assert.equal(Object.keys(dataset).length,0)
  const again=launch({localStorage})
  assert.equal(again.dataset.pangeaFollow,'manual')
  assert.equal(again.dataset.pangeaShape,'ripple')
  again.unmount()
})

test('system preference wins without discarding chosen style, follow policy or speed',()=>{
  const {store,dataset,style,win,system,unmount,motionDuration}=launch()
  const received=[]
  win.addEventListener('pangea:motion-change',event=>received.push(event.detail))
  store.change({shape:'moon',follow:'manual',background:'rich',speed:'relaxed'})
  assert.equal(motionDuration(200),250)
  system(true)
  for(const key of ['Transition','Hover','Background'])assert.equal(dataset['pangea'+key],'off')
  assert.equal(dataset.pangeaText,'direct')
  assert.equal(dataset.pangeaFollow,'manual')
  assert.equal(received.at(-1).reduced,true)
  assert.equal(style.get('--pangea-motion-fast'),'0ms')
  store.change({shape:'orbit',text:'sentence'})
  assert.equal(dataset.pangeaText,'direct')
  system(false)
  assert.equal(dataset.pangeaText,'sentence')
  assert.equal(dataset.pangeaBackground,'rich')
  assert.equal(dataset.pangeaShape,'orbit')
  unmount()
  system(true)
  assert.deepEqual(dataset,{})
})

test('Desktop refresh retains taps, reused loopback ports do not revive last session settings',async()=>{
  const localStorage=storage(),sessionStorage=storage()
  localStorage.setItem('pangea:appearance-v1','{"shape":"orbit"}')
  localStorage.setItem('pangea:reduce-motion','1')
  const display={motion:{shape:'moon'},reduced:false,saveMotion:()=>true,reduceMotion:()=>true}
  const first=launch({localStorage,sessionStorage,display})
  assert.equal(first.dataset.pangeaShape,'moon')
  assert.equal(first.dataset.pangeaMotion,'full')
  first.store.change({shape:'rose'},true)
  first.unmount()
  const reload=launch({localStorage,sessionStorage,display})
  assert.equal(reload.dataset.pangeaShape,'rose')
  assert.equal(reload.dataset.pangeaMotion,'quiet')
  reload.unmount()
  const restart=launch({localStorage,display:{...display,motion:{shape:'ripple'}}})
  assert.equal(restart.dataset.pangeaMotion,'full')
  assert.equal(restart.dataset.pangeaShape,'ripple')
  restart.unmount()
})

test('only the most recent save result counts, retry never drops retained settings',async()=>{
  const requests=[],display={saveMotion(value){const p=Promise.withResolvers();requests.push({...p,value});return p.promise},reduceMotion:()=>false}
  const {store,dataset,unmount}=launch({display})
  store.change({shape:'moon'})
  store.change({shape:'orbit'})
  requests[1].resolve(true)
  requests[0].reject(Error('obsolete'))
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(store.read().temporary,false)
  store.change({text:'direct'})
  requests[2].resolve(false)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(store.read().temporary,true)
  assert.equal(dataset.pangeaText,'direct')
  assert.equal(dataset.pangeaShape,'orbit')
  store.change({text:'direct'})
  assert.equal(requests[3].value.shape,'orbit')
  requests[3].resolve(true)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(store.read().temporary,false)
  unmount()
})
