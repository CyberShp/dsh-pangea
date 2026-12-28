import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BuildLink, openBuildLink } from '../src/fault-injection-view.js'

test('explicit build links use native handoff with clear failure and web fallback', async t=>{
  const calls=[]
  const previous={window:globalThis.window, open:globalThis.open}
  t.after(()=>Object.assign(globalThis,previous))
  globalThis.open=()=>assert.fail('installed builds must not call window.open')
  const desktop={open:async url=>{calls.push(url);return 'opened'}}
  globalThis.window={__PANGEA_BUILD_LINK__:desktop}
  for (const url of ['http://ci/project','https://ci/job/2?report=1']) await openBuildLink(url)
  await assert.rejects(openBuildLink('file:///local'),/HTTP/)
  await assert.rejects(openBuildLink('https://a:b@example.org'),/HTTP/)
  assert.deepEqual(calls,['http://ci/project','https://ci/job/2?report=1'])
  desktop.open=async()=>{throw Error('sensitive path')}
  await assert.rejects(openBuildLink('https://ci/'),/复制/)
  desktop.open=async()=>'blocked'
  await assert.rejects(openBuildLink('https://ci/'),/系统浏览器/)
  delete window.__PANGEA_BUILD_LINK__
  globalThis.open=(...args)=>calls.push(args)
  await openBuildLink('https://ci/')
  assert.deepEqual(calls.at(-1),['https://ci/','_blank','noopener,noreferrer'])
})

test('history and multi-repository build errors expose a copy action only for valid addresses',async t=>{
  let message='', copied=''
  const React={
    createElement:(name,props,...children)=>({name,props,children}),
    useState:()=>[message,value=>{message=value}],
  }
  const previous=Object.getOwnPropertyDescriptor(globalThis,'navigator')
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{clipboard:{writeText:async value=>{copied=value}}}})
  t.after(()=>previous ? Object.defineProperty(globalThis,'navigator',previous) : delete globalThis.navigator)
  const render = url => BuildLink({React,url,label:'打开',open:async()=>{throw new Error('打开失败')}})
  const url='https://ci/job?id=1'
  await render(url).children[0].props.onClick()
  const failed=render(url)
  assert.equal(failed.children[1].children[0],'打开失败')
  await failed.children[2].props.onClick()
  assert.equal(copied,url)
  assert.equal(message,'链接已复制')
  const secret='https://private:secret@ci/'
  assert.doesNotMatch(JSON.stringify(render(secret)), /secret|复制链接/)
})
