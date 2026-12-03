import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { spawn } from 'node:child_process'
import vm from 'node:vm'

const require = createRequire(import.meta.url)
const identity = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]
const MAX_BYTES = 64 * 1024 * 1024, MAX_PIXELS = 16 * 1024 * 1024
function fail(message) { throw new Error(`Unsupported or invalid b3dm: ${message}`) }
function matrix(a) { if (!Array.isArray(a) && !ArrayBuffer.isView(a) || a.length !== 16 || !Array.from(a).every(Number.isFinite)) fail('invalid transform'); return Array.from(a) }
function mul(a,b) { const c=Array(16).fill(0); for(let j=0;j<4;j++)for(let i=0;i<4;i++)for(let k=0;k<4;k++)c[j*4+i]+=a[k*4+i]*b[j*4+k]; return c }
function point(m,p) { const r=[0,1,2,3].map(i=>m[i]*p[0]+m[4+i]*p[1]+m[8+i]*p[2]+m[12+i]); if(!r.every(Number.isFinite)||Math.abs(r[3]-1)>1e-7) fail('non-affine transform'); return r.slice(0,3) }
function nodeMatrix(n) {
  if(n.matrix) { if(n.translation||n.rotation||n.scale) fail('node matrix and TRS'); return matrix(n.matrix) }
  const t=n.translation??[0,0,0], s=n.scale??[1,1,1], q=n.rotation??[0,0,0,1]
  if(t.length!==3||s.length!==3||q.length!==4||![...t,...s,...q].every(Number.isFinite)||Math.abs(Math.hypot(...q)-1)>1e-4) fail('invalid node TRS')
  const [x,y,z,w]=q
  return [(1-2*(y*y+z*z))*s[0],2*(x*y+z*w)*s[0],2*(x*z-y*w)*s[0],0, 2*(x*y-z*w)*s[1],(1-2*(x*x+z*z))*s[1],2*(y*z+x*w)*s[1],0, 2*(x*z+y*w)*s[2],2*(y*z-x*w)*s[2],(1-2*(x*x+y*y))*s[2],0, ...t,1]
}
function parse(body) {
  if(!Buffer.isBuffer(body)) body=Buffer.from(body)
  if(body.length<48||body.length>MAX_BYTES||body.toString('ascii',0,4)!=='b3dm'||body.readUInt32LE(4)!==1||body.readUInt32LE(8)!==body.length) fail('header')
  const ftj=body.readUInt32LE(12),ftb=body.readUInt32LE(16),btj=body.readUInt32LE(20),btb=body.readUInt32LE(24),off=28+ftj+ftb+btj+btb
  if(off+20>body.length) fail('feature table lengths')
  let ft; try { ft=ftj?JSON.parse(body.subarray(28,28+ftj).toString('utf8').trim()):{} } catch { fail('feature table JSON') }
  let rtc=ft.RTC_CENTER??[0,0,0]
  if(!Array.isArray(rtc)&&rtc&&Number.isInteger(rtc.byteOffset)) { const p=28+ftj+rtc.byteOffset; if(rtc.byteOffset<0||p+12>28+ftj+ftb)fail('RTC_CENTER'); rtc=[0,4,8].map(i=>body.readFloatLE(p+i)) }
  if(!Array.isArray(rtc)||rtc.length!==3||!rtc.every(Number.isFinite))fail('RTC_CENTER')
  const payload=body.subarray(off),length=payload.readUInt32LE(8)
  if(payload.toString('ascii',0,4)!=='glTF'||payload.readUInt32LE(4)!==2||length<20||length>payload.length||payload.length-length>7||payload.subarray(length).some(n=>n!==0))fail('GLB header')
  const g=payload.subarray(0,length)
  let pos=12,json,bin
  while(pos<g.length) { if(pos+8>g.length)fail('GLB chunk'); const len=g.readUInt32LE(pos),type=g.readUInt32LE(pos+4); pos+=8; if(pos+len>g.length)fail('GLB chunk'); if(type===0x4e4f534a&&!json){try{json=JSON.parse(g.subarray(pos,pos+len).toString('utf8').trim())}catch{fail('glTF JSON')}} else if(type===0x004e4942&&!bin)bin=g.subarray(pos,pos+len);else fail('GLB chunk type'); pos+=len }
  if(!json||!bin||json.asset?.version!=='2.0'||json.buffers?.length!==1||json.buffers[0].uri||json.buffers[0].byteLength>bin.length)fail('glTF buffers')
  for(const x of json.extensionsRequired??[]) if(!['KHR_draco_mesh_compression','KHR_texture_basisu','KHR_materials_unlit'].includes(x))fail(`required extension ${x}`)
  return {json,bin,rtc}
}
function view(doc,index) { const v=doc.json.bufferViews?.[index]; if(!v||v.buffer!==0||!Number.isInteger(v.byteLength)||v.byteLength<0||!Number.isInteger(v.byteOffset??0)||(v.byteOffset??0)<0||(v.byteOffset??0)+v.byteLength>doc.bin.length)fail('buffer view'); return doc.bin.subarray(v.byteOffset??0,(v.byteOffset??0)+v.byteLength) }
function accessor(doc,index,type) {
  const a=doc.json.accessors?.[index], components={SCALAR:1,VEC2:2,VEC3:3}[type], sizes={5121:1,5123:2,5125:4,5126:4,5120:1,5122:2};
  if(!a||a.type!==type||a.sparse||!Number.isSafeInteger(a.count)||a.count<0||a.count>3000000||!sizes[a.componentType])fail('accessor')
  const v=doc.json.bufferViews?.[a.bufferView], b=view(doc,a.bufferView), size=sizes[a.componentType], stride=v.byteStride??components*size, offset=a.byteOffset??0
  if(!Number.isInteger(stride)||stride<components*size||!Number.isInteger(offset)||offset<0||offset+(a.count?((a.count-1)*stride+components*size):0)>b.length)fail('accessor bounds')
  const read={5121:'readUInt8',5123:'readUInt16LE',5125:'readUInt32LE',5126:'readFloatLE',5120:'readInt8',5122:'readInt16LE'}[a.componentType]
  return {count:a.count,get(i){ if(!Number.isInteger(i)||i<0||i>=a.count)fail('index bounds'); return Array.from({length:components},(_,c)=>{let x=b[read](offset+i*stride+c*size);if(a.normalized){if(a.componentType===5126)fail('normalized float'); x=a.componentType===5120?Math.max(x/127,-1):a.componentType===5122?Math.max(x/32767,-1):x/({5121:255,5123:65535,5125:4294967295}[a.componentType])} if(!Number.isFinite(x))fail('nonfinite accessor');return x})} }
}
let dracoPromise, basisPromise
async function dracoMesh(doc, ext) {
  dracoPromise??=require('draco3d').createDecoderModule({})
  const d=await dracoPromise, decoder=new d.Decoder(), buf=new d.DecoderBuffer(), mesh=new d.Mesh()
  try {
    const b=view(doc,ext.bufferView);buf.Init(new Int8Array(b),b.length)
    if(decoder.GetEncodedGeometryType(buf)!==d.TRIANGULAR_MESH)fail('Draco geometry')
    const status=decoder.DecodeBufferToMesh(buf,mesh);if(!status.ok())fail('Draco decode')
    const count=mesh.num_points(), faces=mesh.num_faces();if(count>3000000||faces>3000000)fail('Draco size')
    const attrs={}
    for(const name of ['POSITION','TEXCOORD_0']) if(ext.attributes?.[name]!==undefined) {
      const a=decoder.GetAttributeByUniqueId(mesh,ext.attributes[name]);if(!a?.ptr)fail('Draco attribute');const n=name==='POSITION'?3:2;if(a.num_components()!==n)fail('Draco components')
      const arr=new d.DracoFloat32Array();try { if(!decoder.GetAttributeFloatForAllPoints(mesh,a,arr))fail('Draco attribute');const values=new Float32Array(count*n);for(let i=0;i<values.length;i++)values[i]=arr.GetValue(i);attrs[name]={count,get(i){if(i<0||i>=count)fail('Draco index');return Array.from(values.subarray(i*n,i*n+n))}} }finally{d.destroy(arr)}
    }
    const ind=new Uint32Array(faces*3), face=new d.DracoInt32Array();try{for(let i=0;i<faces;i++){decoder.GetFaceFromMesh(mesh,i,face);for(let j=0;j<3;j++)ind[i*3+j]=face.GetValue(j)}}finally{d.destroy(face)}
    return {attrs,indices:{count:ind.length,get:i=>[ind[i]]}}
  } finally { d.destroy(mesh);d.destroy(buf);d.destroy(decoder) }
}
async function basis() {
  basisPromise??=(async()=>{const dir=join(dirname(require.resolve('@loaders.gl/textures')),'libs'), source=await readFile(join(dir,'basis_encoder.js'),'utf8'), wasmBinary=await readFile(join(dir,'basis_encoder.wasm')); const module={exports:{}}; vm.runInNewContext(source,{module,exports:module.exports,require,__dirname:dir,__filename:join(dir,'basis_encoder.js'),process,Buffer,console,WebAssembly,URL,TextDecoder,TextEncoder,setTimeout,clearTimeout},{filename:'basis_encoder.js'}); const m=await module.exports({wasmBinary});m.initializeBasis();return m})()
  return basisPromise
}
async function decodeImage(doc,image,pythonPath) {
  if(!image||image.uri||image.bufferView===undefined)fail('external texture')
  const b=view(doc,image.bufferView)
  if(image.mimeType==='image/ktx2') {
    const m=await basis(), f=new m.KTX2File(new Uint8Array(b));try{if(!f.startTranscoding())fail('KTX2 decode');const {width,height}=f.getImageLevelInfo(0,0,0);if(!width||!height||width*height>MAX_PIXELS)fail('texture size');const size=f.getImageTranscodedSizeInBytes(0,0,0,13);if(size!==width*height*4)fail('KTX2 size');const data=new Uint8Array(size);if(!f.transcodeImage(data,0,0,0,13,0,-1,-1))fail('KTX2 transcode');return {width,height,data}}finally{f.close();f.delete()}
  }
  if(!['image/png','image/jpeg'].includes(image.mimeType))fail('texture format')
  return await new Promise((resolve,reject)=>{
    const code='import sys,io,struct\nfrom PIL import Image\nim=Image.open(io.BytesIO(sys.stdin.buffer.read()))\nw,h=im.size\nassert w>0 and h>0 and w*h<=16777216\nim=im.convert("RGBA")\nsys.stdout.buffer.write(struct.pack("<II",w,h)+im.tobytes())'
    const child=spawn(pythonPath,['-c',code],{stdio:['pipe','pipe','ignore']}), chunks=[];let size=0,done=false
    const finish=(err,value)=>{if(done)return;done=true;clearTimeout(timer);err?reject(new Error('Unsupported or invalid b3dm: image decode')):resolve(value)}
    const timer=setTimeout(()=>{child.kill();finish(true)},30000)
    child.on('error',()=>finish(true));child.stdin.on('error',()=>{});child.stdout.on('data',c=>{size+=c.length;if(size>MAX_PIXELS*4+8){child.kill();finish(true)}else chunks.push(c)})
    child.on('close',code=>{if(code||size<8)return finish(true);const data=Buffer.concat(chunks),width=data.readUInt32LE(0),height=data.readUInt32LE(4);if(!width||!height||width*height>MAX_PIXELS||data.length!==width*height*4+8)return finish(true);finish(false,{width,height,data:data.subarray(8)})});child.stdin.end(b)
  })
}
function wrap(v,mode) { if(!Number.isFinite(v))fail('UV coordinate');if(mode===33071)return Math.max(0,Math.min(1-Number.EPSILON,v));if(mode===33648){const n=Math.floor(v),f=v-n;return n%2?1-f:f}if(mode===10497)return v-Math.floor(v);fail('texture wrap') }
function srgb(linear) { return Math.round(255*(linear<=0.0031308?12.92*linear:1.055*linear**(1/2.4)-0.055)) }
function color(mat,texture,uv) {
  const f=mat.factor; if(!texture)return [...f.slice(0,3).map(srgb),Math.round(f[3]*255)]
  const u=wrap(uv[0],texture.wrapS),v=wrap(uv[1],texture.wrapT),x=Math.min(texture.width-1,Math.floor(u*texture.width)),y=Math.min(texture.height-1,Math.floor(v*texture.height)),i=(y*texture.width+x)*4
  return [0,1,2,3].map(k=>{const value=texture.data[i+k]/255;if(k===3)return Math.round(value*f[k]*255);const linear=value<=0.04045?value/12.92:((value+0.055)/1.055)**2.4;return srgb(linear*f[k])})
}
function clipTriangle(vertices, clip) {
  if (!clip) return vertices
  const lower=[clip.x0,clip.minY,clip.z0],upper=[clip.x1,clip.maxY+1,clip.z1]
  for(let axis=0;axis<3;axis++) {
    if(vertices.every(v=>v.position[axis]<lower[axis])||vertices.every(v=>v.position[axis]>=upper[axis]))return []
  }
  let polygon=vertices
  for(let axis=0;axis<3;axis++)for(const [bound,sign] of [[lower[axis],1],[upper[axis],-1]]) {
    if(!polygon.length)return polygon
    const output=[]
    let previous=polygon.at(-1),prevDistance=sign*(previous.position[axis]-bound)
    for(const current of polygon) {
      const distance=sign*(current.position[axis]-bound)
      if((distance>=0)!==(prevDistance>=0)) {
        const t=prevDistance/(prevDistance-distance)
        const interpolate=(a,b)=>a.map((value,i)=>value+t*(b[i]-value))
        output.push({position:interpolate(previous.position,current.position),uv:previous.uv?interpolate(previous.uv,current.uv):null})
      }
      if(distance>=0)output.push(current)
      previous=current;prevDistance=distance
    }
    polygon=output
  }
  return polygon
}
/** Project receives a world [x,y,z] in metres and returns local [x,y,z] in metres.
 * emit receives {x,y,z,color:[r,g,b]} integer voxel positions. Duplicate positions are possible.
 * clip is optional {x0,z0,x1,z1,minY,maxY}; x1/z1 are exclusive, Y bounds inclusive. */
export async function voxelizeB3dm(body,{transform=identity,project,clip,emit,maxSamples=20000000,pythonPath='python3'}={}) {
  if(typeof project!=='function'||typeof emit!=='function'||!Number.isSafeInteger(maxSamples)||maxSamples<1||typeof pythonPath!=='string'||!pythonPath||/[\x00-\x1f\x7f]/.test(pythonPath))throw new Error('Invalid voxelization options')
  if(clip&&(![clip.x0,clip.z0,clip.x1,clip.z1,clip.minY,clip.maxY].every(Number.isSafeInteger)||clip.x0>=clip.x1||clip.z0>=clip.z1||clip.minY>clip.maxY))throw new Error('Invalid voxel clip')
  const doc=parse(body), j=doc.json, root=matrix(transform), up=[1,0,0,0, 0,0,1,0, 0,-1,0,0, 0,0,0,1], rtc=[...identity];rtc[12]=doc.rtc[0];rtc[13]=doc.rtc[1];rtc[14]=doc.rtc[2]
  const outer=mul(root,mul(rtc,up)), cache=new Map();let triangles=0,samples=0,emitted=0,textureBytes=0
  async function material(index) {
    const m=index===undefined?{}:j.materials?.[index];if(!m)fail('material');if(m.alphaMode&&m.alphaMode!=='OPAQUE')fail('alpha material');const p=m.pbrMetallicRoughness??{},factor=p.baseColorFactor??[1,1,1,1];if(factor.length!==4||!factor.every(x=>Number.isFinite(x)&&x>=0&&x<=1))fail('base color')
    if(!p.baseColorTexture)return {factor};const t=p.baseColorTexture;if((t.texCoord??0)!==0||t.extensions)fail('texture coordinate set or transform');const tex=j.textures?.[t.index];if(!tex)fail('texture');const imageIndex=tex.extensions?.KHR_texture_basisu?.source??tex.source;if(imageIndex===undefined)fail('texture source');if(!cache.has(imageIndex)){const image=await decodeImage(doc,j.images?.[imageIndex],pythonPath);textureBytes+=image.data.byteLength;if(textureBytes>MAX_BYTES)fail('texture memory limit');cache.set(imageIndex,image)}const image=cache.get(imageIndex),sampler=j.samplers?.[tex.sampler]??{};return {factor,texture:{...image,wrapS:sampler.wrapS??10497,wrapT:sampler.wrapT??10497}}
  }
  async function primitive(p,matrixWorld) {
    if((p.mode??4)!==4||p.targets||p.attributes?.JOINTS_0||p.attributes?.COLOR_0)fail('primitive mode or attributes')
    const mat=await material(p.material);let positions,uvs,indices
    if(p.extensions?.KHR_draco_mesh_compression){const d=await dracoMesh(doc,p.extensions.KHR_draco_mesh_compression);positions=d.attrs.POSITION;uvs=d.attrs.TEXCOORD_0;indices=d.indices}
    else { positions=accessor(doc,p.attributes?.POSITION,'VEC3'); if(p.attributes?.TEXCOORD_0!==undefined)uvs=accessor(doc,p.attributes.TEXCOORD_0,'VEC2');indices=p.indices===undefined?{count:positions.count,get:i=>[i]}:accessor(doc,p.indices,'SCALAR') }
    if(!positions||mat.texture&&!uvs||indices.count%3)fail('primitive geometry'); if(uvs&&uvs.count!==positions.count)fail('UV count')
    for(let i=0;i<indices.count;i+=3){const ids=[0,1,2].map(k=>indices.get(i+k)[0]);const world=ids.map(id=>point(matrixWorld,positions.get(id))),local=world.map(p=>project(p));if(local.some(v=>!Array.isArray(v)||v.length!==3||!v.every(Number.isFinite)))fail('projection');const uv=mat.texture?ids.map(id=>uvs.get(id)):null
      triangles++
      const polygon=clipTriangle(local.map((position,k)=>({position,uv:uv?.[k]??null})),clip)
      for(let fan=1;fan+1<polygon.length;fan++){
        const verts=[polygon[0],polygon[fan],polygon[fan+1]],points=verts.map(v=>v.position),tex=mat.texture?verts.map(v=>v.uv):null
        const edge=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i])), steps=Math.max(1,Math.ceil(Math.max(edge(points[0],points[1]),edge(points[1],points[2]),edge(points[2],points[0]))*Math.SQRT2*2));const needed=(steps+1)*(steps+2)/2;if(!Number.isSafeInteger(needed)||samples+needed>maxSamples)fail('sample limit')
        for(let a=0;a<=steps;a++)for(let b=0;b<=steps-a;b++){samples++;const u=a/steps,v=b/steps, xyz=points[0].map((n,k)=>Math.floor(n+u*(points[1][k]-n)+v*(points[2][k]-n)));if(clip&&(xyz[0]<clip.x0||xyz[0]>=clip.x1||xyz[2]<clip.z0||xyz[2]>=clip.z1||xyz[1]<clip.minY||xyz[1]>clip.maxY))continue;const texcoord=tex&&tex[0].map((n,k)=>n+u*(tex[1][k]-n)+v*(tex[2][k]-n));await emit({x:xyz[0],y:xyz[1],z:xyz[2],color:color(mat,mat.texture,texcoord).slice(0,3)});emitted++}
      }
    }
  }
  async function walk(id,parent,ancestors) {if(ancestors.has(id)||ancestors.size>256)fail('node cycle');const n=j.nodes?.[id];if(!n||n.skin!==undefined||n.weights)fail('node');const m=mul(parent,nodeMatrix(n)), next=new Set(ancestors);next.add(id);if(n.mesh!==undefined){const mesh=j.meshes?.[n.mesh];if(!mesh||!Array.isArray(mesh.primitives))fail('mesh');for(const p of mesh.primitives)await primitive(p,m)}for(const child of n.children??[])await walk(child,m,next)}
  const scene=j.scenes?.[j.scene??0];if(!scene||!Array.isArray(scene.nodes))fail('scene');for(const n of scene.nodes)await walk(n,outer,new Set())
  return {triangles,samples,emitted}
}
