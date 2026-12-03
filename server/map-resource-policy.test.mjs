import test from 'node:test'
import assert from 'node:assert/strict'
import { mapCpuBudget } from './map-resource-policy.mjs'

test('map quotas leave room for other host workloads and ramp up gradually', () => {
  const b = mapCpuBudget({ cores:4,hostUsage:3.8,mapUsage:1.6,previous:320 })
  assert.equal(b.total,92)
  assert.equal(b.collector+b.archive,b.total)
  assert.ok(b.otherPercent+b.total/4<=80)
  const idle = mapCpuBudget({ cores:4,hostUsage:0,mapUsage:0,previous:0 })
  assert.equal(idle.total,20)
  const full = mapCpuBudget({ cores:4,hostUsage:1,mapUsage:1,previous:320 })
  assert.ok(full.total<=320)
  assert.equal(full.archive,100)
})

test('a host already over target leaves only minimum map quotas', () => {
  const b = mapCpuBudget({ cores:4,hostUsage:4,mapUsage:0,previous:320 })
  assert.equal(b.total,2)
  assert.equal(b.collector,1)
  assert.equal(b.archive,1)
  assert.throws(()=>mapCpuBudget({ cores:0,hostUsage:0,mapUsage:0 }))
})
