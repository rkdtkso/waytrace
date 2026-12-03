import test from 'node:test'
import assert from 'node:assert/strict'
import { createCacheInventory } from './cache-inventory.mjs'

test('a scan longer than its interval schedules the next scan from completion', async () => {
  let time=0, release, scans=0
  const inventory=createCacheInventory({now:()=>time,scan:()=>{scans++;return new Promise(resolve=>{release=resolve})}})
  const pending=inventory.refresh()
  await Promise.resolve()
  time=600000
  assert.equal(inventory.due(),false)
  assert.equal(inventory.refresh(),pending)
  release({satellite:100,models:200});await pending
  assert.equal(inventory.status().completedAt,600000)
  assert.equal(inventory.due(),false)
  time=899999;assert.equal(inventory.due(),false)
  time=900000;assert.equal(inventory.due(),true)
  assert.equal(scans,1)
})

test('writes during a scan remain counted and a new eviction triggers a refresh',async()=>{
 let time=0,release
 const inventory=createCacheInventory({now:()=>time,scan:()=>new Promise(resolve=>{release=resolve})})
 inventory.add('satellite',100)
 const pending=inventory.refresh();await Promise.resolve()
 inventory.add('satellite',30);inventory.add('models',40)
 assert.deepEqual(inventory.bytes(),{satellite:130,models:40})
 time=100;release({satellite:100,models:0});await pending
 assert.deepEqual(inventory.bytes(),{satellite:130,models:40})
 time=200;assert.equal(inventory.due(90),false)
 assert.equal(inventory.due(150),true)
})

test('a failed scan retains the safe estimate and does not immediately retry',async()=>{
 let time=0
 const inventory=createCacheInventory({now:()=>time,scan:async()=>{time=700000;throw Object.assign(Error('disk failure'),{code:'EIO'})}})
 inventory.add('models',250)
 await assert.rejects(inventory.refresh(),{code:'EIO'})
 assert.deepEqual(inventory.bytes(),{satellite:0,models:250})
 assert.equal(inventory.status().errorCode,'EIO')
 assert.equal(inventory.due(),false)
})
