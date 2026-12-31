import * as T from 'three';
import type { Course } from '../world/course';
import { roadWater } from '../world/wet';
import { QUARRY, quarryJunction } from '../world/quarry';
import { BRIDGE_FLOOR, sideRoad, FORK_WIDTH, startRunoff } from '../world/fork';
import { COAST_PATH } from '../world/coast';
import { coastBank } from './coast-bank';
import { PINE } from '../world/pine';
import { Noise2, rng, smooth } from '../core/math';
import { MAX_AI } from '../race/grid';
import { createHeadlamp } from './lighting';

const noise = new Noise2(876);
export function groundY(course: Course, s: number, d: number) {
  const h = course.surface(s, d);
  const f = course.fork, offset = sideRoad(f, s);
  if (offset * d > 0) {
    const local = Math.abs(d - offset);
    const ravine = smooth(f.lip - 12, f.lip - 3, s) * smooth(f.landing + 12, f.landing + 3, s);
    const cut = ravine * smooth(FORK_WIDTH + 2.5, FORK_WIDTH, local);
    const bank = f.coastStart !== undefined && s > f.end
      ? smooth(FORK_WIDTH + 5, FORK_WIDTH + 1, local) : smooth(FORK_WIDTH + 3, FORK_WIDTH, local);
    if (bank > 0 || cut > 0) {
      const native = naturalGround(course, s, d, h, offset);
      return native + (h - native) * bank - cut * (h - course.sample(course.y, s) - BRIDGE_FLOOR);
    }
  }
  return naturalGround(course, s, d, h, offset);
}

function naturalGround(course: Course, s: number, d: number, h: number, offset: number) {
  if (course.def.id === 'COAST') return coastBank(course, s, d, h, offset);
  const m = s - course.startS;
  const u = Math.abs(d) - (course.def.id === 'PINE' ? startRunoff(m) : 0);
  if (u <= 6) return h;
  const bank =
    smooth(6, 32, u) * (3.8 + 2.6 * noise.at(s / 42, d / 21)) +
    smooth(6, 12, u) * 0.5 * noise.at(s / 4, d / 3) +
    smooth(24, 95, u) * (13 + 7 * noise.at(s / 50, d / 19));
  if (course.quarry && (course.def.quarryCut || d < 0)) {
    const join = quarryJunction(course.def, s, course.finishS);
    return h + bank * (1 - join) - join * smooth(6, 10, u) * .32;
  }
  if (course.def.id === 'PINE' && d < -7 && m > 380 && m < 1070) {
    const bankD = u + Math.min(0, offset);
    const channel = Math.min(1, (bankD - 7) / 3.5, (19 - bankD) / 3.5);
    if (channel > 0) {
      const weight = smooth(380, 395, m) * smooth(1070, 1055, m);
      return (h + bank) * (1 - weight) + (course.surface(s, 0) - 1.3 * channel) * weight;
    }
  }
  return h + bank;
}

// A tileable texture with gravel, ridges and multiscale noise packed into its channels.
export function noiseMap() {
  const size = 512,
    data = new Uint8Array(size * size * 4),
    rand = rng(419);
  const field = new Float32Array(size * size);
  for (let a = 0; a < field.length; a++) field[a] = rand.next();
  function sample(x: number, y: number, w: number) {
    const ix = Math.floor(x),
      iy = Math.floor(y),
      f = smooth(0, 1, x - ix),
      g = smooth(0, 1, y - iy);
    const a = (iy % w) * size,
      b = ((iy + 1) % w) * size,
      i = ix % w,
      j = (ix + 1) % w;
    return (field[a + i] * (1 - f) + field[a + j] * f) * (1 - g) + (field[b + i] * (1 - f) + field[b + j] * f) * g;
  }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      let v = 0,
        a = 0.46;
      for (let k = 8; k <= 512; k *= 2) {
        v += sample((x * k) / size, (y * k) / size, k) * a;
        a *= 0.56;
      }
      data[i * 4] = Math.min(255, v * 250);
      data[i * 4 + 1] = field[i] * 255;
      data[i * 4 + 2] = sample(x / 4, y / 4, 128) * 255;
      data[i * 4 + 3] = sample(x / 16, y / 16, 32) * 255;
    }
  const tex = new T.DataTexture(data, size, size, T.RGBAFormat);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.magFilter = T.LinearFilter;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

const vertex = `
attribute float branch;
varying float forkD;
#ifdef CANYON
attribute vec3 erosion;
varying vec3 wear;
#endif
varying vec2 uvRoad;
varying vec3 pos;
varying vec3 norm;
void main(){
#ifdef CANYON
  wear=erosion;
#endif
  pos=position;
  norm=normal;
  uvRoad=uv;
  forkD=branch;
  gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
}`;

export function roadUniforms(noiseTex: T.Texture, mirrorMap: T.Texture, lamp: T.SpotLight) {
  return {
    noiseTex: { value: noiseTex },
    mirrorMap: { value: mirrorMap },
    t: { value: 0 },
    screen: { value: new T.Vector2() },
    useMirror: { value: 1 },
    fogDensity: { value: 0.008 },
    rainAmount: { value: 0.4 },
    sunAmount: { value: 0 },
    dusk: { value: 0 },
    night: { value: 0 },
    lampStrength: { value: 1 },
    rivalCount: { value: 0 },
    rivalOrigins: { value: Array.from({ length: MAX_AI }, () => new T.Vector3()) },
    rivalAxes: { value: Array.from({ length: MAX_AI }, () => new T.Vector3()) },
    lampPosition: { value: lamp.position },
    lampAxis: { value: new T.Vector3(0, 0, -1) },
    fogColor: { value: new T.Vector3(0.68, 0.75, 0.76) },
  };
}

export const headlightShader = `
// Project the bike's low beam into world space. The centre optic reaches
// further than the soft flood light on the shoulders. Neither follows the
// helmet camera when it tilts or the trailing camera when it swings wide.
float headlight(vec3 delta,vec3 axis) {
  float z=dot(delta.xz,axis.xz);
  if(z<=0. || z>=65.) return 0.;
  float side=abs(dot(delta.xz,vec2(-axis.z,axis.x)));
  float depth=z*axis.y-delta.y;
  float cutoff=smoothstep(-.95,.1,depth)*(1.-smoothstep(1.5+.08*z,2.5+.14*z,depth));
  float width=.4+.27*z;
  float beam=1.-smoothstep(.30,1.08,side/width);
  float spill=1.-smoothstep(.32,1.,side/(.68+.53*z));
  float nearLight=spill*.46/(1.+.0036*z*z)*smoothstep(.28,1.66,z);
  float reach=beam*.8/(1.+.00095*z*z)*smoothstep(.84,3.2,z);
  return (nearLight+reach)*cutoff*(1.-smoothstep(32.,65.,z));
}`;

const fragment = `
varying float forkD;
uniform sampler2D noiseTex, mirrorMap, wetMap;
uniform vec2 tide;
uniform vec2 bridge;
uniform float t, useMirror, wetLength, fogDensity, rainAmount, sunAmount, region;
uniform float dusk, night;
uniform vec3 lampPosition, lampAxis;
uniform int rivalCount;
uniform float lampStrength;
uniform vec3 rivalOrigins[${MAX_AI}], rivalAxes[${MAX_AI}];
uniform vec3 fogColor;
uniform vec2 screen;
#ifdef CANYON
varying vec3 wear;
#endif
varying vec2 uvRoad;
varying vec3 pos;
varying vec3 norm;
${headlightShader}
// A ring stays fixed in road space for its entire lifetime. Seeding the next
// strike per cell keeps the pattern from following the camera down the course.
vec3 rainRing(vec2 road,float seconds){
  vec2 cell=road*1.84;
  vec3 hash=fract(vec3(floor(cell).xyx)*vec3(.1031,.11369,.13787));
  hash+=dot(hash,hash.zyx+19.19);
  float cycle=seconds*1.35+fract(hash.x*hash.z);
  vec2 centre=.32+.36*fract((hash.xy+floor(cycle))*vec2(.618,.389)+hash.z);
  vec2 d=fract(cell)-centre;
  float radius=length(d), age=fract(cycle);
  float gap=radius-.29*age;
  float crest=1.-smoothstep(.0,.041,abs(gap));
  float trough=1.-smoothstep(.0,.036,abs(gap+.049));
  float fade=smoothstep(.01,.10,age)*(1.-smoothstep(.31,.92,age));
  return vec3(d/max(.018,radius),1.)*(crest-.65*trough)*fade;
}
void main(){
  vec2 uv=uvRoad;
  float roadEdge=min(abs(uv.x),abs(uv.x-forkD)*${(5 / FORK_WIDTH).toFixed(4)});
#ifdef TRAIL
  roadEdge*=${(5 / QUARRY.cutHalfWidth).toFixed(4)};
#endif
#ifdef PINE_SURFACE
  if(forkD>0.) roadEdge=min(abs(uv.x),abs(uv.x-forkD)*${(5 / PINE.width).toFixed(4)});
#endif
  vec3 eye=cameraPosition-pos;
  float dist=length(eye);
  vec4 n=texture2D(noiseTex,uv/11.);
  vec4 fine=texture2D(noiseTex,uv/3.7);
  vec4 big=texture2D(noiseTex,uv/43.);
  float wet=texture2D(wetMap,vec2((uv.x+6.)/12.,(uv.y+4.)/wetLength)).r*(1.-smoothstep(5.8,6.,abs(uv.x)));
#ifdef CANYON
  // Shared mud and tyre scuffs are anchored to the ground, so there is
  // no straight texture seam where one road crosses the other's shoulder.
  float apron=wear.z;
  if(apron>0.) {
    vec2 soil=pos.zx;
    n=mix(n,texture2D(noiseTex,soil/11.),apron);
    fine=mix(fine,texture2D(noiseTex,soil/3.7),apron);
    big=mix(big,texture2D(noiseTex,soil/43.),apron);
  }
  // Water cuts across the slope. Wheel smears drift independently, fade out
  // or merge with those cuts instead of following a set of parallel tracks.
  float drift=1.36*(big.r-.5)+.46*(big.a-.5)+.18*(n.r-.5)+.044*(n.b-.5);
  vec4 rut=texture2D(noiseTex,vec2((uv.x+drift)*.24,uv.y*.016));
  vec4 wash=texture2D(noiseTex,vec2(uv.x*.033,(uv.y-.53*uv.x+drift)*.14));
  if(apron>0.) {
    rut=mix(rut,texture2D(noiseTex,vec2((pos.z+drift)*.24,pos.x*.016)),apron);
    wash=mix(wash,texture2D(noiseTex,vec2(pos.z*.033,(pos.x-.53*pos.z+drift)*.14)),apron);
  }
  float edge=roadEdge+4.2*(big.r-.5)+1.24*(big.a-.5)+1.07*(n.r-.5)+.4*(n.b-.5);
  float verge=smoothstep(3.1,7.4,edge+1.24*(wash.r-.5))*(1.-apron);
  float hollow=smoothstep(.008,.047,-wear.x)*(1.-apron);
  float scour=smoothstep(.46,.83,wash.r+.26*(n.a-.5)+.12*(fine.b-.5));
  float tracks=smoothstep(.41,.76,rut.r+.23*(rut.b-.5)+.20*(n.r-.5));
  float worn=clamp(.63*tracks+.45*hollow+.36*scour+.19*(rut.a-.5),0.,1.)*(1.-verge);
  float clay=smoothstep(.22,.81,.58*big.r+.64*n.r-.1+.27*(wash.a-.5));
  vec3 color=mix(vec3(.255,.127,.084),vec3(.565,.295,.167),clay);
  color=mix(color,vec3(.145,.091,.073),worn*.87);
  float sand=smoothstep(.17,.93,wear.y+.63*(n.r-.5)+.62*(big.a-.5)+.32*(wash.r-.5));
  color=mix(color,vec3(.61,.393,.22),sand*(.81-.46*worn));
  color=mix(color,vec3(.47,.229,.126)*(.54+.87*clay)*(.6+.4*norm.y),verge);
  float grit=(fine.g-.5)*.119+(n.g-.5)*.112+(n.b-.5)*.147+(fine.r-.5)*.142;
  color+=grit*vec3(1.,.77,.62)+vec3(.18,.145,.12)*smoothstep(.74,.96,n.g+.25*(fine.b-.5))*(1.-.82*worn);
  // Small clods catch light on the lip and cast short, ragged shadows.
  float debris=smoothstep(.35,.69,big.a+.26*verge-.31*worn);
  float lip=texture2D(noiseTex,(uv+vec2(.022,-.018))/11.).b;
  if(apron>0.) lip=mix(lip,texture2D(noiseTex,(pos.zx+vec2(.022,-.018))/11.).b,apron);
  float clods=smoothstep(.65,.94,n.b+.16*(fine.r-.5))-smoothstep(.58,.90,lip);
  color+=vec3(.23,.148,.088)*debris*clods;
  color*=.96+.42*(big.r-.5)+.17*(big.b-.5)+.45*norm.x-.35*norm.z;
  // Broken films in small depressions pick up the sky. Only the deeper,
  // mapped pools generate rain rings and the full reflection.
  float rim=(n.a-.5)*.37+.81*(n.r-.5)+.22*(n.b-.5)+.47*(wash.r-.5);
  float water=wet+rim*(.43+1.25*wet*(1.-wet)+.58*(1.-hollow))+.29*(big.a-.5);
  float basin=smoothstep(${QUARRY.water[0]-8}.,${QUARRY.water[0]}.,uv.y)
    *(1.-smoothstep(${QUARRY.water[1]}.,${QUARRY.water[1]+8}.,uv.y));
  water=mix(water,wet+.16*rim,basin);
  float pool=smoothstep(.42,.61,water)*(1.-smoothstep(5.4,6.,abs(uv.x)));
  float film=smoothstep(.44,.73,.42*hollow+.45*worn+.48*scour+.38*(n.a-.5)+.27*(fine.r-.5));
  float sheen=clamp(.04+rainAmount*(.09+.69*film+.14*worn+.16*(n.b-.5))+.12*wet,0.,.87);
#elif defined(COAST_SURFACE)
  float extra=3.25*smoothstep(${COAST_PATH.exit - 75}.,${COAST_PATH.exit - 20}.,uv.y)
    *(1.-smoothstep(${COAST_PATH.mergeEnd - 40}.,${COAST_PATH.mergeEnd}.,uv.y));
  roadEdge=min(roadEdge,abs(uv.x)-extra);
  float bank=abs(uv.x-forkD);
  float tidal=(1.-smoothstep(tide.x-16.,tide.x,abs(uv.y-${COAST_PATH.gate}.)))
    *(1.-smoothstep(${COAST_PATH.width - .6},${COAST_PATH.width + .3},bank));
  wet=max(wet,tidal*(.46+.54*tide.y));
  // Wind and runoff leave broad, broken patches in the coastal gravel. The
  // drift varies along the road, so the surface has no painted lane rhythm.
  float drift=1.25*(big.r-.5)+.62*(big.a-.5)+.24*(n.r-.5);
  vec4 rut=texture2D(noiseTex,vec2((uv.x+drift)*.31,uv.y*.027+.014*(big.b-.5)));
  float edge=roadEdge+.92*(big.r-.5)+.53*(n.r-.5)+.35*(fine.r-.5);
  float off=smoothstep(4.7,5.8,edge+.32*(rut.b-.5));
  float verge=smoothstep(5.15,6.45,edge+1.13*(big.a-.5)+.43*(rut.r-.5));
  float roadNoise=(fine.g-.5)*.19+(n.g-.5)*.15+(n.b-.5)*.16+(fine.r-.5)*.14;
  float worn=clamp(.38*rut.r+.25*big.r+.24*n.r+.18*(rut.b-.5)+.14*(n.b-.5),0.,1.);
  vec3 color=mix(vec3(.255,.255,.228),vec3(.105,.125,.126),worn);
  color+=roadNoise+(big.b-.5)*.039+(big.r-.5)*.11;
  color+=vec3(.14,.128,.095)*smoothstep(.69,.91,n.g+.14*fine.r)*(1.-.78*worn);
  color=mix(color,color*.83+vec3(.048,.039,.025),off);
  // The bank changes from wet shingle to salt grass and exposed rock.
  // Read the slope in world space to keep the ledges continuous round bends.
  vec3 normal=normalize(norm);
  vec4 face=texture2D(noiseTex,vec2(uv.y*.11,pos.y*.12+uv.x*.027));
  float mottling=.56*n.r+.64*big.r+.23*(big.a-.5);
  float layer=pos.y+.13*pos.x-.08*pos.z+1.9*big.r+.48*face.r;
  float seam=smoothstep(.44,.97,sin(3.7*layer)+.4*(n.a-.5));
  float exposed=smoothstep(.14,.55,1.-normal.y+.45*(mottling-.58)+.24*(face.a-.5));
  float altitude=pos.y+1.6*(big.r-.5)+.5*(n.a-.5);
  vec3 shingle=mix(vec3(.16,.21,.22),vec3(.56,.50,.38),smoothstep(.04,1.02,altitude));
  vec3 grass=mix(vec3(.12,.21,.164),vec3(.51,.52,.275),smoothstep(.29,.91,mottling));
  vec3 stone=mix(vec3(.22,.26,.29),vec3(.57,.56,.51),.5*mottling+.62*face.r)-.087*seam;
  vec3 slope=mix(shingle,grass,smoothstep(.38,2.25,altitude));
  slope=mix(slope,stone,exposed);
  slope+=mix(roadNoise*.78+.19*(fine.b-.5)+.13*(n.a-.5),.27*(face.b-.5)+.19*(face.g-.5),exposed);
  slope*=.78+.35*normal.y-.23*normal.x-.18*normal.z;
  color=mix(color,slope,verge);
  float roadside=mix(1.,.68,smoothstep(3.8,6.7,edge));
  float shadow=1.-.27*smoothstep(-3.,6.,uv.x)*smoothstep(.32,.73,big.r+n.r*.54);
  color*=roadside*shadow;
  float pool=smoothstep(.39,.62,wet+.17*(n.b-.5)+.62*(n.r-.5)+.28*(big.a-.5));
  float wave=sin(uv.y*5.6+uv.x*2.1+t*2.8+4.*n.r);
  pool=max(pool,tidal*(.64+.36*tide.y));
  color=mix(color,vec3(.074,.18,.203)+.036*wave,tidal*tide.y*.84);
  color+=vec3(.23,.28,.26)*tidal*smoothstep(.8,.96,wave+.3*n.g-.16);
  float sheen=clamp(.04+pow(worn,3.)*.29+(rut.r-.5)*.13+(.5-fine.g)*.12,0.,.56);
#elif defined(PINE_SURFACE)
  // Twin tyre wear wanders with the soil and leaf litter instead of tracing
  // ruler-straight parallel grooves along the forest road.
  float drift=1.08*(big.r-.5)+.51*(big.a-.5)+.29*(n.r-.5)+.12*(fine.b-.5);
  vec4 rut=texture2D(noiseTex,vec2((uv.x+drift)*.39,uv.y*.034+.018*(big.b-.5)));
  float edge=roadEdge+.88*(big.r-.5)+.49*(n.r-.5)+.31*(fine.r-.5);
  float off=smoothstep(4.65,5.8,edge+.34*(rut.b-.5));
  float verge=smoothstep(5.05,6.48,edge+1.19*(big.a-.5)+.47*(rut.r-.5));
  float trackDistance=abs(min(abs(uv.x+drift),abs(uv.x-forkD+drift))-(.76+.25*(rut.r-.5)+.13*(big.b-.5)));
  float ruts=(1.-smoothstep(.12,.48,trackDistance))*(.48+.28*rut.b);
  float roadNoise=(fine.g-.5)*.15+(n.g-.5)*.13+(n.b-.5)*.14+(fine.r-.5)*.18;
  float litter=smoothstep(.53,.87,n.g+.21*fine.b+.15*(big.a-.5));
  float worn=clamp(.34*rut.r+.2*big.r+.2*n.r+.52*ruts+.11*(rut.b-.5),0.,1.);
  vec3 color=mix(vec3(.255,.205,.142),vec3(.105,.108,.086),worn);
  color=mix(color,color+vec3(.075,.056,.028),litter*(1.-.62*worn));
  color+=roadNoise+(big.b-.5)*.035+(big.r-.5)*.12;
  color+=vec3(.13,.112,.067)*smoothstep(.7,.92,n.g+fine.r*.16)*(1.-.8*worn);
  color=mix(color,color*.84+vec3(.052,.032,.012),off);
  vec3 grass=mix(vec3(.075,.125,.088),vec3(.32,.37,.20),n.r*.7+big.r*.52-.17);
  grass+=roadNoise*.72+.19*(fine.b-.5);
  color=mix(color,grass*(.7+.3*norm.y),verge);
  float roadside=mix(1.,.66,smoothstep(3.7,6.75,edge));
  float shadow=1.-.3*smoothstep(-3.,6.,uv.x)*smoothstep(.3,.74,big.r+n.r*.56);
  color*=roadside*shadow;
  float pool=smoothstep(.39,.62,wet+.17*(n.b-.5)+.65*(n.r-.5)+.29*(big.a-.5));
  float sheen=clamp(.04+pow(worn,3.)*.31+(rut.r-.5)*.14+(.5-fine.g)*.12,0.,.56);
#endif
  // Shade the cut underneath the timber spans and their broken ends.
  float shadowS=smoothstep(bridge.x-12.,bridge.x-4.,uv.y)*(1.-smoothstep(bridge.y+4.,bridge.y+12.,uv.y));
  float under=shadowS*(1.-smoothstep(3.1,5.7,abs(uv.x-forkD)+n.r-.5));
  color*=1.-under*(.66+.18*big.r);
  color*=mix(vec3(1.),vec3(1.27,1.17,1.04),sunAmount);
  color*=mix(vec3(1.),vec3(.78,.86,.94),max(0.,rainAmount-.4)*1.66);
  vec3 gravel=max(color,vec3(.02));
  color+=dusk*(gravel*vec3(.08,-.23,-.30)+vec3(.018,.005,.009));
  color+=night*(gravel*vec3(-.84,-.73,-.53)+vec3(.006,.014,.027));
  float ripple=texture2D(noiseTex,uv*.31+vec2(0.,.08*t)).b;
  vec2 offset=vec2((n.r-.5)*.034+(n.g-.5)*.023,(fine.b-.5)*.045+(n.b-.5)*.038);
  vec3 ring=vec3(0.);
  if(useMirror>.5 && pool>.03 && dist<14.) {
    ring=rainRing(uv,t)*min(1.5,rainAmount*2.5)*pool*(1.-smoothstep(5.,14.,dist));
    offset+=vec2(.013,.028)*ring.xy;
  }
  vec2 reflUv=vec2(gl_FragCoord.x/screen.x,1.-gl_FragCoord.y/screen.y);
  vec3 sky=mix(vec3(.32,.42,.43),vec3(.75,.82,.85),smoothstep(-.75,.1,-uv.x*.14+.26*big.r));
  sky*=vec3(1.)+dusk*vec3(.36,-.23,-.48)+night*vec3(-.91,-.77,-.59);
  vec3 refl=mix(sky,texture2D(mirrorMap,reflUv+offset*(1.-.66*pool)+.009*(ripple-.5)).rgb,useMirror*.76);
  refl=mix(refl,mix(vec3(.68,.79,.82),fogColor,dusk+night),.18);
  float grazing=clamp(1.-abs(dot(normalize(norm),normalize(eye))),0.,1.);
  color=mix(color,refl,sheen*(1.-verge)*(.12+.83*grazing));
#ifdef CANYON
  float wetEdge=smoothstep(.05,.45,water);
  color*=1.-wetEdge*.37;
  vec3 silt=mix(vec3(.72,.53,.40),vec3(.99,.94,.89),.31+.55*hollow+.23*rim);
  silt=mix(silt,vec3(.74,1.03,1.19),basin);
  color=mix(color,refl*silt*(.85+.22*ripple+.15*rim),pool*(.43+.51*grazing));
  color+=basin*vec3(.08,.14,.17)*smoothstep(.27,.46,water)*(1.-pool)*(.6+.55*n.b);
  color+=.085*wetEdge*(1.-pool)*smoothstep(.58,.97,n.g);
#else
  float wetEdge=smoothstep(.14,.44,wet);
  color*=1.-wetEdge*.25;
  color=mix(color,refl*(.82+.13*ripple)+vec3(.021,.05,.063),pool*(.35+.54*grazing));
  color+=.16*wetEdge*(1.-pool)*smoothstep(.63,.91,n.g);
#endif
  color+=.107*ring.z;
  if(night+dusk>0.){
    float riderLight=lampStrength*headlight(pos-lampPosition,lampAxis);
    // Avoid overexposing wet gravel when several headlights overlap.
    float otherLight=0.;
    for(int i=0;i<${MAX_AI};i++){
      if(i>=rivalCount) break;
      otherLight=max(otherLight,headlight(pos-rivalOrigins[i],rivalAxes[i]));
    }
    float light=(max(riderLight,.49*otherLight)+.08*otherLight)*(night+.31*dusk);
    // Loose gravel scatters the beam. Water keeps the sky reflection, with
    // brighter catches on the near bank of each ripple and wet tyre rut.
    vec3 lit=gravel*vec3(1.45,1.35,1.14)+vec3(.094,.077,.048);
    float glint=smoothstep(.62,.94,n.g+.17*(ripple-.5)+.36*ring.z);
    vec3 liquid=vec3(.098,.115,.14)+vec3(.24,.30,.36)*glint;
    color+=light*(mix(lit,liquid,pool)+.19*glint*sheen);
  }
  float fade=1.-exp(-fogDensity*fogDensity*dist*dist);
  gl_FragColor=vec4(mix(color,fogColor,fade),1.);
}`;

export function roadMesh(c: Course, noiseTex: T.Texture, mirrorMap: T.Texture) {
  const vertices = [],
    uv = [],
    indices = [];
  const coast = c.def.id === 'COAST';
  const sand = c.def.zones.filter(zone => zone.kind === 'SAND');
  const erosion: number[] = [];
  const branch: number[] = [];
  const cross = coast
    ? [-26, -23, -21, -19, -18, -17, -16, -15, -14, -13, -12, -11, -10, -9, -8, -7, -6.35]
    : [-95, -75, -58, -46, -33, -25, -21, -19, -17.5, -15.5, -13, -10.5, -8.5, -8, -7, -6.35];
  for (let x = -6; x <= 6; x += 0.5) cross.push(x);
  if (coast) {
    // The first band stretches across the marsh. The second follows the
    // shortcut and keeps its shoulders at the same density as the main road.
    for (let d = 6.5; d < 9; d += .125) cross.push(d);
    for (let d = 9; d <= 23; d += .5) cross.push(d);
    // Shape the crest and turn the far edge below sea level, staying
    // inside the tightest turn radius even at the tip of the shortcut.
    cross.push(25, 27, 29, 32, 35, 38, 40, 43, 45);
  } else {
    cross.push(6.5, 7, 8, 9, 10, 12, 14, 16, 19, 23, 27, 32, 38, 43, 48, 55, 68, 80, 95);
    for (let d = 7; d <= 16; d += 0.5) {
      if (!cross.includes(d * c.fork.side)) cross.push(d * c.fork.side);
    }
  }
  if (c.def.id === 'PINE') {
    // Limit the far banks to the inside radius. Wider strips can fold
    // over themselves and cover the next leg of a switchback.
    for (let i = cross.length - 1; i >= 0; i--) if (Math.abs(cross[i]) > PINE.bankLimit) cross.splice(i, 1);
    cross.push(-PINE.bankLimit, PINE.bankLimit);
    for (let d = 7; d <= PINE.inset + 5; d++) if (!cross.includes(d)) cross.push(d);
  }
  if (c.quarry) {
    const width = c.def.quarryCut ? 18 : 27;
    for (let i = cross.length - 1; i >= 0; i--) if (Math.abs(cross[i]) >= width) cross.splice(i, 1);
    cross.push(-width, width);
  }
  cross.sort((a, b) => a - b);
  for (let s = 0; s < c.n; s++) {
    const offset = sideRoad(c.fork, s);
    // Keep the main road on top where the two meshes share an apron.
    const apron = c.quarry ? quarryJunction(c.def, s, c.finishS) : 0;
    const sink = c.def.quarryCut ? .018 * apron : 0;
    // Move a dense band with the shortcut, preserving the grid stride.
    const stretch = coast ? Math.max(0, offset - 12.5) : 0;
    let sediment = 0;
    for (const zone of sand) {
      const u = 2 * (s - zone.s) / zone.len - 1;
      sediment = Math.max(sediment, smooth(1.28, .57, Math.abs(u)));
    }
    for (let i = 0; i < cross.length; i++) {
      const d = cross[i] + stretch * smooth(6.5, 9, cross[i]),
        p = c.pointAt(s, d, { x: 0, z: 0 });
      const j = vertices.length / 3,
        k = cross.length;
      const skirt = coast && i === k - 1;
      vertices.push(p.x, skirt ? -2 : groundY(c, s, d) - sink, p.z);
      uv.push(d, s - c.startS);
      branch.push(offset);
      if (c.quarry) erosion.push(c.quarry(s, d), sediment, apron);
      if (i > 0 && s > 0) indices.push(j - k - 1, j - k, j, j - k - 1, j, j - 1);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setIndex(indices);
  geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setAttribute('branch', new T.Float32BufferAttribute(branch, 1));
  if (c.quarry) geo.setAttribute('erosion', new T.Float32BufferAttribute(erosion, 3));
  geo.computeVertexNormals();
  // Preserve the tyres' pool centres and dry lines. Vary only the shoreline
  // on eroded ground so the same bank is torn up on every lap.
  const wetLength = c.finishS - c.startS + 8;
  const w = 192,
    h = 4096,
    data = new Uint8Array(w * h);
  for (const a of roadWater(c.def)) {
    const cy = ((a.s + 4) / wetLength) * h,
      ry = (a.rs / wetLength) * h;
    for (let y = Math.max(0, Math.floor(cy - 1.4 * ry)); y < Math.min(h, cy + 1.4 * ry); y++)
      for (let x = 0; x < w; x++) {
        const d = ((x + 0.5) / w) * 12 - 6;
        let dist = Math.hypot((d - a.d) / a.rd, (y + 0.5 - cy) / ry);
        if (c.quarry && dist > .53 && dist < 1.4) {
          const s = ((y + 0.5) / h) * wetLength - 4;
          const wash = a.s >= QUARRY.water[0] && a.s <= QUARRY.water[1];
          dist += (wash ? .35 : 1) * (.15 * noise.at(s / 2.3, d / .82) + .08 * noise.at(s, d * 3.2));
        }
        data[y * w + x] = Math.max(data[y * w + x], Math.round(255 * smooth(1.24, 0.76, dist)));
      }
  }
  const wetMap = new T.DataTexture(data, w, h, T.RedFormat);
  wetMap.minFilter = wetMap.magFilter = T.LinearFilter;
  wetMap.needsUpdate = true;
  const lamp = createHeadlamp();
  const mat = new T.ShaderMaterial({
    defines: c.def.quarryCut ? { CANYON: 1, TRAIL: 1 } : c.quarry ? { CANYON: 1 }
      : coast ? { COAST_SURFACE: 1 } : { PINE_SURFACE: 1 },
    vertexShader: vertex,
    fragmentShader: fragment,
    uniforms: {
      ...roadUniforms(noiseTex, mirrorMap, lamp),
      region: { value: coast ? 0 : c.def.id === 'PINE' ? 1 : 2 },
      bridge: { value: new T.Vector2(c.fork.lip - c.startS, c.fork.landing - c.startS) },
      wetMap: { value: wetMap },
      tide: { value: new T.Vector2() },
      wetLength: { value: wetLength },
    },
  });
  const road = new T.Mesh(geo, mat);
  road.onBeforeRender = (_, scene) => {
    if (scene.fog instanceof T.FogExp2) mat.uniforms.fogDensity.value = scene.fog.density;
  };
  // Beyond 320 m the road shader is already fully fogged. Submit only
  // nearby rows, with a margin for turns, the bank and the lead-in.
  const stride = (cross.length - 1) * 6;
  return Object.assign(road, {
    lamp,
    showAt(s: number) {
      const row = Math.floor(s);
      const first = Math.max(0, row - 120) * stride;
      geo.setDrawRange(first, Math.min(500 * stride, geo.index!.count - first));
    },
  });
}
