import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
const built = await build({ stdin: { contents: "export * from './src/data/railReview'; export * from './src/data/palettes'; export {getStatusLabel} from './src/data/geoUtils'; export * from './src/data/railGeometry'", resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', write: false })
const { applyRailReview, confirmRailJourney, isRailConfirmed, railServiceMark, pendingRailTargets, getStatusLabel, withRailGeometry, PALETTES, getMapModeColor, getModeInk } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`)
const luminance = hex => {
  const channels = [1,3,5].map(i => parseInt(hex.slice(i,i+2),16)/255).map(c => c <= .04045 ? c/12.92 : ((c+.055)/1.055)**2.4)
  return channels[0]*.2126+channels[1]*.7152+channels[2]*.0722
}
const contrast = (a,b) => (Math.max(luminance(a),luminance(b))+.05)/(Math.min(luminance(a),luminance(b))+.05)

const lab = hex => {
  const [r, g, b] = [1,3,5].map(i => parseInt(hex.slice(i,i+2),16)/255).map(c => c <= .04045 ? c/12.92 : ((c+.055)/1.055)**2.4)
  const x = (.4124*r+.3576*g+.1805*b)/.95047, y = .2126*r+.7152*g+.0722*b, z = (.0193*r+.1192*g+.9505*b)/1.08883
  const f = t => t > .008856 ? Math.cbrt(t) : 7.787*t+16/116
  return [116*f(y)-16, 500*(f(x)-f(y)), 200*(f(y)-f(z))]
}
const colorDistance = (a, b) => Math.hypot(...lab(a).map((v, i) => v - lab(b)[i]))

const toHex = rgb => '#' + rgb.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')
const linear = c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4
const encode = v => v <= .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055
// Machado et al. (2009), full red-weak and green-weak vision, applied to linear colour values.
const COLOUR_BLINDNESS = {
  protan: [[.152286, 1.052583, -.204868], [.114503, .786281, .099216], [-.003882, -.048116, 1.051998]],
  deutan: [[.367322, .860646, -.227968], [.280085, .672501, .047413], [-.011820, .042940, .968881]],
}
const seenWith = (hex, matrix) => {
  const [r, g, b] = [1,3,5].map(i => linear(parseInt(hex.slice(i,i+2),16)/255))
  return toHex(matrix.map(row => encode(row[0]*r + row[1]*g + row[2]*b)))
}

test('every theme keeps all travel modes clearly apart on a light and a dark map, also for red-green colour blindness', () => {
  const modes = ['train','subway','bus','car','flight','walk']
  for (const palette of PALETTES) for (const theme of ['light','dark']) {
    const colors = palette.modeColors[theme], background = theme === 'dark' ? '#16181e' : '#f2f4f8'
    modes.forEach((mode, i) => {
      assert.equal(getMapModeColor(mode,palette.id,theme==='dark'),colors[mode])
      assert(contrast(colors[mode],background)>=3.2, `${palette.id}/${theme}/${mode} contrast with the map`)
      for (const other of modes.slice(i+1)) {
        assert(colorDistance(colors[mode],colors[other])>=40, `${palette.id}/${theme} ${mode} vs ${other}`)
        for (const [kind, matrix] of Object.entries(COLOUR_BLINDNESS)) assert(colorDistance(seenWith(colors[mode],matrix),seenWith(colors[other],matrix))>=20, `${palette.id}/${theme} ${mode} vs ${other} with ${kind} vision`)
      }
    })
    for (const mode of ['train','subway','bus']) assert(contrast(colors[mode],getModeInk(colors[mode],palette))>=4.5, `${palette.id}/${theme}/${mode} label ink`)
  }
})

test('rail decisions retain original GPS and geometry; uncertainty or manual edits never fabricate a train', () => {
  const j = { mode:'train', coordinates:[[129,35],[129.1,35.1]], geometry:{source:'unavailable',paths:[]}, confidence:'unconfirmed' }
  const review = { provider:'codex',candidateIndex:0,confidence:'medium',reason:'역과 노선 부합' }
  const candidate = { id:'r',lineName:'동해선',legs:[] }
  const next = applyRailReview(j,{review,candidates:[candidate]})
  assert.deepEqual(next.coordinates,j.coordinates);assert.deepEqual(next.geometry,j.geometry)
  assert.equal(next.train,undefined);assert.equal(next.transit.id,'r');assert.equal(next.confidence,'estimated')
  const unknown = applyRailReview(next,{review:{...review,candidateIndex:null,confidence:'low'},candidates:[candidate]})
  assert.equal(unknown.transit,undefined);assert.equal(unknown.confidence,'unconfirmed')
  const manual = {...j,userCorrected:true};assert.equal(applyRailReview(manual,{review,candidates:[candidate]}),manual)
  assert.throws(()=>applyRailReview(j,{review:{...review,candidateIndex:4},candidates:[candidate]}))
})

test('owner confirmation identifies SRT without inventing GPS or a train number and prevents automatic overwrite', () => {
  const j={id:'rail',mode:'train',confidence:'estimated',coordinates:[[127.104,37.486],[129.139,35.551]],geometry:{source:'unavailable',paths:[]},transit:{id:'srt',lineName:'수서·경부고속선',legs:[{lineId:'SRT'}]},transitReview:{provider:'codex',candidateIndex:0,confidence:'medium',reason:'양 끝 역으로 추정'},note:'keep'}
  assert.equal(railServiceMark(j),'SRT');assert.equal(isRailConfirmed(j),false)
  const confirmed=confirmRailJourney(j,'2026-11-26T00:00:00Z')
  assert.equal(isRailConfirmed(confirmed),true);assert.equal(getStatusLabel(confirmed),'본인 확인')
  assert.equal(confirmed.userCorrected,true);assert.equal(confirmed.confidence,'confirmed')
  assert.deepEqual(confirmed.coordinates,j.coordinates);assert.deepEqual(confirmed.geometry,j.geometry);assert.equal(confirmed.note,'keep')
  assert.equal(confirmed.train,undefined);assert.equal(confirmed.transitReview,j.transitReview)
  assert.equal(pendingRailTargets([{date:'2026-01-01',items:[{kind:'journey',journey:confirmed}]}]).length,0)
  assert.equal(applyRailReview(confirmed,{review:{candidateIndex:null,confidence:'low'},candidates:[]}),confirmed)
  assert.throws(()=>confirmRailJourney({...j,transit:undefined}))
})

test('SRT endpoint-only rides use the public high-speed track shape while original observations remain unchanged', () => {
  const from={name:'수서',coordinate:[127.104,37.486]},to={name:'울산',coordinate:[129.1386,35.5514]}
  const j={mode:'train',coordinates:[from.coordinate,to.coordinate],geometry:{source:'unavailable',paths:[]},transit:{legs:[{lineId:'SRT',from,to}]}}
  const display=withRailGeometry(j)
  assert.equal(display.geometry.source,'rail');assert(display.geometry.paths[0].length>1000)
  assert.equal(j.geometry.source,'unavailable');assert.equal(display.coordinates,j.coordinates)
  assert.equal(withRailGeometry(display),display)
  const reverse=withRailGeometry({...j,coordinates:[to.coordinate,from.coordinate],transit:{legs:[{lineId:'SRT',from:to,to:from}]}})
  assert.deepEqual(reverse.geometry.paths[0],[...display.geometry.paths[0]].reverse())
  for(const other of [
    {...j,transit:{legs:[{lineId:'KTX',from,to}]}},
    {...j,transit:{legs:[{lineId:'SRT',from,to:{name:'부산',coordinate:[129.042,35.115]}}]}},
    {...j,coordinates:[[120,30],to.coordinate]},
    {...j,geometry:{source:'recorded',paths:[[from.coordinate,to.coordinate]]}},
    {...j,transit:{legs:[]}},
  ])assert.equal(withRailGeometry(other),other)
})
