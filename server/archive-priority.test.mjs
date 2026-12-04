import test from 'node:test'
import assert from 'node:assert/strict'
import { archiveFirst } from './archive-priority.mjs'

test('archive priority pauses above 20 GB and resumes only at or below 15 GB',()=>{
 assert.equal(archiveFirst(20e9),false)
 assert.equal(archiveFirst(20e9+1),true)
 assert.equal(archiveFirst(18e9,true),true)
 assert.equal(archiveFirst(15e9,true),false)
 assert.throws(()=>archiveFirst(NaN))
})
