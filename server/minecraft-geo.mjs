// Korea 2000 / Unified CS (EPSG:5179), one grid metre per Minecraft block.
// X points east, Z south; (0,0) is 127.5E,38N. Heights retain metres above sea level.
const A=6378137,F=1/298.257222101,E2=F*(2-F),EP=E2/(1-E2),K=.9996,LON=127.5*Math.PI/180,LAT=38*Math.PI/180
const rad=Math.PI/180
function meridian(p){return A*((1-E2/4-3*E2**2/64-5*E2**3/256)*p-(3*E2/8+3*E2**2/32+45*E2**3/1024)*Math.sin(2*p)+(15*E2**2/256+45*E2**3/1024)*Math.sin(4*p)-35*E2**3/3072*Math.sin(6*p))}
const M0=meridian(LAT)
export function projectKorea(lon,lat){
  if(!Number.isFinite(lon)||!Number.isFinite(lat)||lon<120||lon>140||lat<25||lat>45)throw Error('Coordinate is outside the Korean projection')
  const p=lat*rad,s=Math.sin(p),c=Math.cos(p),t=Math.tan(p)**2,n=A/Math.sqrt(1-E2*s*s),q=EP*c*c,a=c*(lon*rad-LON)
  const x=K*n*(a+(1-t+q)*a**3/6+(5-18*t+t*t+72*q-58*EP)*a**5/120)
  const north=K*(meridian(p)-M0+n*Math.tan(p)*(a*a/2+(5-t+9*q+4*q*q)*a**4/24+(61-58*t+t*t+600*q-330*EP)*a**6/720))
  return [x,-north]
}
export function unprojectKorea(x,z){
  const m=M0-z/K,mu=m/(A*(1-E2/4-3*E2**2/64-5*E2**3/256)),e=(1-Math.sqrt(1-E2))/(1+Math.sqrt(1-E2))
  const p=mu+(3*e/2-27*e**3/32)*Math.sin(2*mu)+(21*e*e/16-55*e**4/32)*Math.sin(4*mu)+151*e**3/96*Math.sin(6*mu)+1097*e**4/512*Math.sin(8*mu)
  const s=Math.sin(p),c=Math.cos(p),t=Math.tan(p)**2,q=EP*c*c,n=A/Math.sqrt(1-E2*s*s),r=A*(1-E2)/(1-E2*s*s)**1.5,d=x/(n*K)
  return [(LON+(d-(1+2*t+q)*d**3/6+(5-2*q+28*t-3*q*q+8*EP+24*t*t)*d**5/120)/c)/rad,(p-n*Math.tan(p)/r*(d*d/2-(5+3*t+10*q-4*q*q-9*EP)*d**4/24+(61+90*t+298*q+45*t*t-252*EP-3*q*q)*d**6/720))/rad]
}
export function ecefToWorld([x,y,z]){
  const b=A*(1-1/298.257223563),e2=1-b*b/(A*A),p=Math.hypot(x,y),q=Math.atan2(z*A,p*b)
  const lat=Math.atan2(z+(A*A-b*b)/(b*b)*b*Math.sin(q)**3,p-e2*A*Math.cos(q)**3),lon=Math.atan2(y,x),n=A/Math.sqrt(1-e2*Math.sin(lat)**2),h=p/Math.cos(lat)-n
  const [east,south]=projectKorea(lon/rad,lat/rad)
  return [east,h+64,south]
}
export function regionBounds(rx,rz){
  const points=[]
  for(const dx of [0,256,512])for(const dz of [0,256,512])points.push(unprojectKorea(rx*512+dx,rz*512+dz))
  return [Math.min(...points.map(p=>p[0])),Math.min(...points.map(p=>p[1])),Math.max(...points.map(p=>p[0])),Math.max(...points.map(p=>p[1]))]
}
export const identityMatrix=()=>[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
export function multiplyMatrices(a,b){const out=Array(16).fill(0);for(let c=0;c<4;c++)for(let r=0;r<4;r++)for(let k=0;k<4;k++)out[c*4+r]+=a[k*4+r]*b[c*4+k];return out}
export function transformPoint(m,[x,y,z]){return [m[0]*x+m[4]*y+m[8]*z+m[12],m[1]*x+m[5]*y+m[9]*z+m[13],m[2]*x+m[6]*y+m[10]*z+m[14]]}

