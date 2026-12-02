import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runCodexJson, checkCodex } from './codex-json.mjs'

test('uses saved-account CLI auth, one structured turn and stdin without inheriting API keys',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'waytrace-cli-test-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const binPath=join(dir,'codex'),trace=join(dir,'trace.json')
  await writeFile(binPath,`#!/usr/bin/env node
const fs=require('node:fs');const args=process.argv.slice(2);
if(args[0]==='login'){process.stdout.write('Logged in using ChatGPT');process.exit(0)}
let prompt='';process.stdin.on('data',s=>prompt+=s);process.stdin.on('end',()=>{
 fs.writeFileSync(${JSON.stringify(trace)},JSON.stringify({args,prompt,hasApiKey:Boolean(process.env.OPENAI_API_KEY||process.env.CODEX_API_KEY)}));
 fs.writeFileSync(args[args.indexOf('-o')+1],JSON.stringify({reviews:[]}));
 process.stdout.write(JSON.stringify({type:'turn.completed'})+'\\n');
});`,{mode:0o700})
  assert(await checkCodex({binPath}))
  assert.deepEqual(await runCodexJson({binPath,model:'fixture-model',prompt:'review all tasks together',schema:{type:'object'},timeoutMs:5000}),{reviews:[]})
  const capture=JSON.parse(await readFile(trace,'utf8'))
  assert.equal(capture.prompt,'review all tasks together');assert.equal(capture.hasApiKey,false)
  assert(capture.args.includes('--output-schema'));assert(capture.args.includes('--ephemeral'))
  assert(capture.args.includes('features.shell_tool=false'));assert(capture.args.includes('features.multi_agent=false'))
  assert(!capture.args.includes(capture.prompt))
})

test('CLI quota errors are classified; a hung invocation is terminated',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'waytrace-cli-test-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const quota=join(dir,'quota'),hang=join(dir,'hang')
  await writeFile(quota,`#!/usr/bin/env node\nconsole.log(JSON.stringify({type:'error',message:'usage_limit_reached'}));process.exit(1)`,{mode:0o700})
  await writeFile(hang,`#!/usr/bin/env node\nsetInterval(()=>{},1000)`,{mode:0o700})
  await assert.rejects(runCodexJson({binPath:quota,model:'fixture',prompt:'x',schema:{},timeoutMs:2000}),e=>e.status===429)
  await assert.rejects(runCodexJson({binPath:hang,model:'fixture',prompt:'x',schema:{},timeoutMs:50}),e=>e.status===504)
})
