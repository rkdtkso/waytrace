import test from 'node:test'
import assert from 'node:assert/strict'
import { mapCpuBudget, mapWorkload } from './map-resource-policy.mjs'

test('map quotas leave room for other host workloads and ramp up gradually', () => {
  const b = mapCpuBudget({ cores:4,hostUsage:3.8,mapUsage:1.6,previous:320 })
  assert.equal(b.total,92)
  assert.equal(b.collector+b.archive,b.total)
  assert.ok(b.otherPercent+b.total/4<=80)
  const idle = mapCpuBudget({ cores:4,hostUsage:0,mapUsage:0,previous:0 })
  assert.equal(idle.total,20)
  const full = mapCpuBudget({ cores:4,hostUsage:1,mapUsage:1,previous:320 })
  assert.ok(full.total<=320)
  assert.equal(full.archive,Math.floor(full.total/2))
})

function storage(fill,backlog=0){
 return{updatedAt:new Date(100000).toISOString(),cacheBytes:{satellite:fill*60e9,models:0},cachePool:{maxBytes:60e9,stagingBytes:0},cacheInventory:{completedAt:90000},archiveBacklog:{paused:false,bytes:backlog},lanes:{satellite:{state:'running'},models:{state:'running'}}}
}

test('empty storage favors downloads and filling storage continuously shifts CPU to uploads',()=>{
 const low=mapWorkload(storage(.05,1e9),100000),mid=mapWorkload(storage(.5,8e9),100000),high=mapWorkload(storage(.85,10e9),100000)
 assert.equal(low.mode,'download-first');assert.equal(low.collectorShare,.85)
 assert.ok(low.collectorShare>mid.collectorShare);assert.ok(mid.collectorShare>high.collectorShare)
 assert.equal(high.mode,'upload-first');assert.ok(Math.abs(high.collectorShare-.2)<1e-9)
 const args={cores:4,hostUsage:3,mapUsage:1,previous:320}
 const download=mapCpuBudget({...args,collectorShare:low.collectorShare}),upload=mapCpuBudget({...args,collectorShare:high.collectorShare})
 assert.equal(download.total,upload.total);assert.ok(download.collector>download.archive);assert.ok(upload.archive>upload.collector)
})

test('backlog and staged files increase pressure even when raw cache partitions are empty',()=>{
 assert.equal(mapWorkload(storage(0,17e9),100000).mode,'upload-first')
 const p=storage(0);p.cachePool.stagingBytes=50e9
 assert.equal(mapWorkload(p,100000).mode,'upload-first')
 p.archiveBacklog.paused=true;p.updatedAt=new Date(0).toISOString()
 assert.equal(mapWorkload(p,100000).mode,'archive-first')
})

test('stale or uninitialized inventory falls back to balanced allocation; paused downloads yield CPU',()=>{
 assert.equal(mapWorkload(storage(.05),200000).mode,'balanced')
 const p=storage(.05);p.cacheInventory.completedAt=null
 assert.equal(mapWorkload(p,100000).valid,false)
 assert.equal(mapWorkload(null,100000).collectorShare,.5)
 const stopped=storage(.95,1e9);stopped.lanes={satellite:{state:'cache-budget'},models:{state:'disk-reserve'}}
 const w=mapWorkload(stopped,100000);assert.equal(w.collectorPaused,true)
 const b=mapCpuBudget({cores:4,hostUsage:3,mapUsage:1,previous:320,collectorPaused:w.collectorPaused})
 assert.equal(b.collector,5)
})

test('a host already over target leaves only minimum map quotas', () => {
  const b = mapCpuBudget({ cores:4,hostUsage:4,mapUsage:0,previous:320 })
  assert.equal(b.total,2)
  assert.equal(b.collector,1)
  assert.equal(b.archive,1)
  assert.throws(()=>mapCpuBudget({ cores:0,hostUsage:0,mapUsage:0 }))
})

test('archive-first moves the existing CPU budget to uploads without raising the total',()=>{
 const args={cores:4,hostUsage:3,mapUsage:1,previous:320}
 const normal=mapCpuBudget(args),priority=mapCpuBudget({...args,archiveFirst:true})
 assert.equal(priority.total,normal.total)
 assert.equal(priority.collector,5)
 assert.equal(priority.archive,priority.total-5)
 assert.ok(priority.archive>normal.archive)
})
