import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, utimes, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pruneCachedFiles } from './cache-budget.mjs'

test('bounded pruning removes the oldest bodies and metadata over multiple streaming passes', async t => {
  const dir=await mkdtemp(join(tmpdir(),'waytrace-cache-prune-'));t.after(()=>rm(dir,{recursive:true,force:true}))
  for(let i=0;i<5;i++){
    await writeFile(join(dir,`${i}.tile`),'123');await writeFile(join(dir,`${i}.json`),'{}')
    await utimes(join(dir,`${i}.tile`),new Date(1000*(i+1)),new Date(1000*(i+1)))
  }
  const removed=[]
  await pruneCachedFiles({directory:dir,extension:'.tile',maxBytes:4,candidateLimit:2,evicted:key=>removed.push(key)})
  assert.deepEqual(removed,['0','1','2','3']);assert.deepEqual((await readdir(dir)).sort(),['4.json','4.tile'])
})
