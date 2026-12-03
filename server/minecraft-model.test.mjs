import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { voxelizeB3dm } from './minecraft-model.mjs'

const textureTests={skip:spawnSync('python3',['-c','import PIL'],{timeout:5000,stdio:'ignore'}).status!==0&&'Optional terrain Python/Pillow environment is not installed'}

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP4z8Dwn4Hh/38AD/kD/Wj/froAAAAASUVORK5CYII=','base64')
function fixture({badIndex=false,unsupported=false,vertices=[[0,0,0,0.1,0.5],[2,0,0,0.75,0.5],[0,2,0,0.1,0.5]]}={}) {
  const verts=Buffer.alloc(60)
  vertices.forEach((v,i)=>v.forEach((x,k)=>verts.writeFloatLE(x,i*20+k*4)))
  const indices=Buffer.alloc(8);[0,1,badIndex?9:2].forEach((v,i)=>indices.writeUInt16LE(v,i*2))
  const bin=Buffer.concat([verts,indices,png,Buffer.alloc((4-png.length%4)%4)])
  const json={asset:{version:'2.0'},buffers:[{byteLength:bin.length}],bufferViews:[{buffer:0,byteOffset:0,byteLength:60,byteStride:20},{buffer:0,byteOffset:60,byteLength:6},{buffer:0,byteOffset:68,byteLength:png.length}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3'},{bufferView:0,byteOffset:12,componentType:5126,count:3,type:'VEC2'},{bufferView:1,componentType:5123,count:3,type:'SCALAR'}],images:[{bufferView:2,mimeType:'image/png'}],samplers:[{wrapS:33071,wrapT:33071}],textures:[{source:0,sampler:0}],materials:[{pbrMetallicRoughness:{baseColorFactor:[0.5,1,1,1],baseColorTexture:{index:0}}}],meshes:[{primitives:[{attributes:{POSITION:0,TEXCOORD_0:1},indices:2,material:0,mode:unsupported?1:4}]}],nodes:[{translation:[2,0,0],mesh:0}],scenes:[{nodes:[0]}],scene:0}
  let j=Buffer.from(JSON.stringify(json));j=Buffer.concat([j,Buffer.alloc((4-j.length%4)%4,32)])
  const glb=Buffer.alloc(12+8+j.length+8+bin.length);glb.write('glTF');glb.writeUInt32LE(2,4);glb.writeUInt32LE(glb.length,8);glb.writeUInt32LE(j.length,12);glb.writeUInt32LE(0x4e4f534a,16);j.copy(glb,20);let p=20+j.length;glb.writeUInt32LE(bin.length,p);glb.writeUInt32LE(0x004e4942,p+4);bin.copy(glb,p+8)
  let ft=Buffer.from(JSON.stringify({BATCH_LENGTH:0,RTC_CENTER:[10,20,30]}));ft=Buffer.concat([ft,Buffer.alloc((8-(28+ft.length)%8)%8,32)])
  const header=Buffer.alloc(28);header.write('b3dm');header.writeUInt32LE(1,4);header.writeUInt32LE(28+ft.length+glb.length,8);header.writeUInt32LE(ft.length,12)
  return Buffer.concat([header,ft,glb])
}

test('voxelizes indexed textured wall with node, Y-up, RTC and tileset transforms',textureTests,async()=>{
  const transform=[1,0,0,0,0,1,0,0,0,0,1,0,100,0,0,1], blocks=[]
  const result=await voxelizeB3dm(fixture(),{transform,project:p=>p,emit:b=>blocks.push(b)})
  assert.equal(result.triangles,1);assert.ok(result.samples>3)
  assert.ok(blocks.every(b=>b.x>=112&&b.x<=114&&b.y===20&&b.z>=30&&b.z<=32))
  assert.ok(blocks.some(b=>b.color[0]===188&&b.color[2]===0));assert.ok(blocks.some(b=>b.color[0]===0&&b.color[2]===255))
  assert.ok(new Set(blocks.map(b=>b.z)).size>1)
})

test('clips output and enforces sample limit',textureTests,async()=>{
  const blocks=[];await voxelizeB3dm(fixture(),{project:p=>p,clip:{x0:12,z0:30,x1:13,z1:31,minY:20,maxY:20},emit:b=>blocks.push(b)})
  assert.ok(blocks.length);assert.ok(blocks.every(b=>b.x===12&&b.y===20&&b.z===30))
  await assert.rejects(voxelizeB3dm(fixture(),{project:p=>p,emit:()=>{},maxSamples:1}),/sample limit/)
})

test('b3dm container padding is outside the embedded GLB length',textureTests,async()=>{
  const original=fixture(),body=Buffer.concat([original,Buffer.alloc(4)])
  body.writeUInt32LE(body.length,8)
  const blocks=[]
  assert.equal((await voxelizeB3dm(body,{project:p=>p,emit:b=>blocks.push(b)})).triangles,1)
  assert.ok(blocks.length)
  body[body.length-1]=1
  await assert.rejects(voxelizeB3dm(body,{project:p=>p,emit:()=>{}}),/GLB header/)
})

test('clips huge triangles before sample limits and interpolates UV coordinates',textureTests,async()=>{
  const clip={x0:12,z0:30,x1:14,z1:32,minY:20,maxY:20},vertices=[[-10000,-10000,0,0,0.5],[10000,-10000,0,1,0.5],[0,10000,0,0.5,0.5]],blocks=[]
  const result=await voxelizeB3dm(fixture({vertices}),{project:p=>p,clip,emit:b=>blocks.push(b),maxSamples:1000})
  assert.ok(result.samples<1000);assert.ok(blocks.length>0)
  assert.ok(blocks.every(b=>b.x>=12&&b.x<14&&b.y===20&&b.z>=30&&b.z<32))
  assert.ok(blocks.some(b=>b.color[2]===255))
  const outside=await voxelizeB3dm(fixture({vertices}),{project:p=>p,clip:{...clip,x0:20000,x1:20002},emit:()=>assert.fail('outside triangle emitted'),maxSamples:1})
  assert.equal(outside.samples,0)
})

test('rejects malformed and unsupported geometry rather than silently skipping it',async()=>{
  for(const body of [Buffer.from('b3dm'),fixture({badIndex:true}),fixture({unsupported:true})]) await assert.rejects(voxelizeB3dm(body,{project:p=>p,emit:()=>{}}),/Unsupported or invalid/)
  await assert.rejects(voxelizeB3dm(fixture(),{project:p=>p,emit:()=>{},pythonPath:'/nonexistent/waytrace-python'}),/image decode/)
})
