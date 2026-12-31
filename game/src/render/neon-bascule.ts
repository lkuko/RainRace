import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Course } from '../world/course';
import { NEON_BRIDGE, type NeonBridgeState } from '../world/neon-bridge';
import { paint } from './geometry';
import { headlightShader } from './ground';
import { addHoist } from './neon-hoist';

// Work in the leaf's own metres. The grain, road studs and joints stay
// fixed to the steel as its projection onto the main straight shortens.
const vertexShader = `
  varying vec2 deck;
  varying vec3 p, up;
  void main() {
    deck = vec2(position.x, -position.z);
    p = (modelMatrix * vec4(position, 1.)).xyz;
    up = mat3(modelMatrix) * vec3(0., 1., 0.);
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
  }`;

const fragmentShader = `
  varying vec2 deck;
  varying vec3 p, up;
  uniform sampler2D noiseTex, mirrorMap;
  uniform vec2 screen;
  uniform vec3 fogColor, lampPosition, lampAxis, guide;
  uniform float fogDensity, useMirror, rainAmount, lampStrength, span, width, direction;
  ${headlightShader}
  float line(float x, float radius) {
    float a = min(.27, fwidth(x)) + .005;
    return 1. - smoothstep(radius-a, radius+a, abs(x));
  }
  void main() {
    float x = abs(deck.x), s = deck.y, edge = width-x;
    float dist = length(cameraPosition-p);
    vec4 grain = texture2D(noiseTex, deck * .31);
    vec4 damp = texture2D(noiseTex, deck * .064);
    float wet = .31 + rainAmount * .46 + .19*damp.z;
    float sweep = line(x - 1.16, .44);
    vec3 asphalt = vec3(.067,.078,.136) + vec3(.075,.084,.12)*(damp.x+.47*grain.y-.52);
    vec3 reflection = mix(vec3(.19,.15,.37),guide,.25);
    if (useMirror > .5) {
      vec2 uv = gl_FragCoord.xy/screen;
      vec2 ripple = (damp.rb-.5)*vec2(.006,.03)+(grain.ab-.5)*vec2(.003,.009);
      vec2 q = vec2(uv.x, 1.-uv.y)+ripple;
      reflection = texture2D(mirrorMap,q).rgb*.44;
      reflection += .28*(texture2D(mirrorMap,q+.003).rgb + texture2D(mirrorMap,q-.003).rgb);
    }
    float grazing = 1.-abs(dot(up,normalize(cameraPosition-p)));
    vec3 rgb = asphalt + reflection * (.19+.4*wet)*(.37+.51*grazing)*(.6+.52*damp.r-.18*sweep);
    rgb += vec3(.115,.16,.22)*lampStrength*headlight(p-lampPosition, lampAxis);
    // Transverse bolted seams, longitudinal drains and comb joint at the tip.
    float joint = min(s,span-s);
    float rib = mod(s+2.,4.)-2.;
    float seam = max(line(rib,.053),line(x-3.95,.029));
    rgb = mix(rgb, vec3(.033,.037,.075), seam*.8);
    rgb += .13*line(rib+.065,.019);
    float bolt = line(abs(rib)-.117,.036)*line(mod(x,.48)-.24,.039);
    rgb += vec3(.42,.48,.57)*bolt;
    float drain = line(edge-.23,.155);
    rgb = mix(rgb,vec3(.082,.102,.143)+.16*line(mod(s,.21)-.1,.026),drain);
    vec3 white = vec3(.78,.87,1.);
    vec3 amber = vec3(1.,.61,.1);
    rgb = mix(rgb,white,.7*line(edge-.63,.072));
    rgb += white*.53*line(x-width*.34,.064)*line(mod(s,8.)-4.,1.85);
    rgb += guide * (.29*exp(-edge*.76)+.79*line(edge-.90,.044));
    rgb += guide * line(edge-1.15,.084)*line(mod(s,1.)-.5,.14);
    // The approach and departure arrows both point in the race direction.
    float arrow = line(mod(s*direction+x*.49,5.)-2.5,.12)*line(x,1.56);
    rgb += guide*.62*arrow*smoothstep(1.2,1.6,joint);
    float tread = line(joint-.74,.27);
    float hatch = line(mod(deck.x+.69*s,1.)-.5,.234);
    rgb = mix(rgb,mix(vec3(.045,.052,.088),amber,hatch),tread*.91);
    float teeth = line(mod(deck.x,.38)-.19,.092);
    vec3 comb = vec3(.087,.093,.121)+vec3(.24,.26,.31)*teeth+.2*line(joint-.33,.025);
    rgb = mix(rgb,comb,line(joint,.38));
    gl_FragColor = vec4(mix(fogColor,rgb,exp(-pow(dist*fogDensity,2.))),1.);
  }`;

/** A pair of identical welded leaves. The two assemblies share all their
 * geometry. Local -Z goes from the trunnion to the centre of the crossing. */
function steelwork(span: number, width: number) {
  const navy = 0x20253e, steel = 0x50617c, zinc = 0xa3b4c6, gold = 0xf9a32b;
  const steelParts: T.BufferGeometry[] = [], strips: T.BufferGeometry[] = [];
  function add(g: T.BufferGeometry, tint: number) {
    const color = paint(g,tint).getAttribute('color'), n = g.getAttribute('normal');
    for (let i=0; i<n.count; i++) {
      const shade = .77 + .23*n.getY(i) + .10*n.getZ(i);
      color.setXYZ(i,color.getX(i)*shade,color.getY(i)*shade,color.getZ(i)*shade);
    }
    steelParts.push(g);
  }
  function box(tint: number, x: number, y: number, s: number, w: number, h: number, l: number, roll = 0) {
    const g = new T.BoxGeometry(w,h,l).rotateX(roll).translate(x,y,-s);
    if (tint) add(g,tint);
    else strips.push(g);
  }
  function pin(tint: number, x: number, y: number, s: number, radius: number, length: number, sides = 12) {
    const g = new T.CylinderGeometry(radius,radius,length,sides).rotateZ(Math.PI/2);
    add(g.translate(x,y,-s),tint);
  }
  // The tapered ends leave room for the two noses to rotate apart.
  box(navy,0,-.12,span/2,2*width+.3,.22,span-.04);
  box(steel,0,-.235,span-.32,2*width+.62,.33,.48);
  box(zinc,0,-.10,span-.046,2*width+.47,.055,.064);
  for (const x of [-4,-2,0,2,4]) {
    box(steel,x,-.52,span/2,.15,.58,span-.44);
    box(navy,x,-.82,span/2,.38,.095,span-.44);
  }
  for (let i=1; i<8; i++) {
    box(steel,0,-.68,i*span/8,width*2,.84,.17);
    box(zinc,0,-1.105,i*span/8,width*2,.055,.32);
  }
  const pitch = (span-.86)/8;
  for (const side of [-1,1]) {
    const x = side*(width+.22);
    // I flanges and an open Warren truss, with gusset plates on the nodes.
    box(steel,x,-.15,span/2,.47,.30,span-.10);
    box(gold,x,-1.34,span/2,.4,.18,span-.76);
    box(navy,x,-1.45,span/2,.49,.06,span-.76);
    for (let i=0; i<8; i++) {
      const s = .43 + pitch*(i+.5), slope = (i%2 ? 1 : -1)*Math.atan2(1.13,pitch);
      box(gold,x,-.77,s,.22,.17,Math.hypot(pitch,1.13),slope);
      box(steel,x,-.77,s-pitch/2,.15,1.05,.16);
      const h = i%2 ? -1.28 : -.27;
      box(steel,x+side*.13,h,s-pitch/2,.065,.32,.44);
      for (const d of [-.11,.11]) pin(zinc,x+side*.17,h,s-pitch/2+d,.043,.043,6);
    }
    // Guard rail lighting is recessed behind a continuous crash beam.
    box(navy,x,.84,span/2,.36,.27,span-.11);
    box(zinc,x,.99,span/2,.39,.042,span-.11);
    box(0,x,.84,span/2,.37,.084,span-.14);
    box(steel,x,.36,span/2,.25,.16,span-.18);
    box(0,x,.073,span/2,.42,.072,span-.16);
    for (let i=0; i<=8; i++) {
      const s = .21+(span-.42)*i/8;
      box(steel,x,.40,s,.24,.81,.18);
      box(gold,x,.44,s,.32,.26,.19);
      for (const h of [.3,.58]) pin(zinc,x-side*.14,h,s,.038,.067,6);
      box(i%2 ? 0xffe99f : 0xfff7ec,x,.895,s,.406,.11,.14);
    }
    // Roller bearing and outer retaining disc, entirely outside the lane.
    pin(navy,x,0,0,.63,.67,24);
    pin(gold,x+side*.34,0,0,.54,.12,24);
    pin(steel,x+side*.405,0,0,.31,.15,18);
    pin(zinc,x+side*.5,0,0,.16,.075,12);
    for (let k=0; k<10; k++) {
      const a = k*Math.PI/5;
      pin(navy,x+side*.42,.432*Math.sin(a),.432*Math.cos(a),.047,.06,6);
    }
  }
  const structure = mergeGeometries(steelParts), lights = mergeGeometries(strips);
  for (const g of [...steelParts,...strips]) g.dispose();
  return { structure, lights };
}

export function addBascule(scene: T.Scene, road: Course, asphalt: T.Mesh<T.BufferGeometry,T.ShaderMaterial>) {
  const { span, entry, end, halfWidth } = NEON_BRIDGE;
  const { structure, lights } = steelwork(span,halfWidth);
  const steel = new T.MeshBasicMaterial({ vertexColors:true }), lamps = new T.MeshBasicMaterial();
  const guide = new T.Vector3();
  const top = new T.PlaneGeometry(2*halfWidth,span).rotateX(-Math.PI/2).translate(0,0,-span/2);
  const points = [entry,end].map(m => {
    const p = new T.Vector3(), s = road.startS+m;
    road.pointAt(s,0,p);
    p.y = road.surface(s,0);
    return p;
  });
  const hinges = points.map((p,i) => {
    const name = i ? 'Bascule east' : 'Bascule west';
    const pivot = new T.Group(), leaf = new T.Group();
    pivot.name = name+' bearing';
    pivot.position.copy(p);
    const to = points[1-i];
    pivot.rotation.y = Math.atan2(p.x-to.x,p.z-to.z);
    leaf.name = name;
    leaf.add(new T.Mesh(structure,steel),new T.Mesh(lights,lamps));
    pivot.add(leaf);
    scene.add(pivot);
    const hoist = addHoist(pivot,span,halfWidth);

    // Only the wet surface samples the road mirror. Hiding it with the road
    // during the reflection pass leaves the girders and lifting gear visible.
    const pavement = new T.Mesh(top,new T.ShaderMaterial({
      uniforms: { ...asphalt.material.uniforms, guide: { value: guide },
        direction: { value: i ? -1 : 1 }, span: { value: span }, width: { value: halfWidth } },
      vertexShader, fragmentShader,
    }));
    pavement.name = name+' pavement';
    pavement.position.copy(p);
    pavement.rotation.set(0,pivot.rotation.y,0,'YXZ');
    asphalt.add(pavement);
    return (angle:number) => {
      pavement.rotation.x = leaf.rotation.x = angle;
      hoist(angle);
    };
  });
  let last = -1;
  return ({ angle,mode }: NeonBridgeState) => {
    const moving = mode === 'raising' || mode === 'lowering';
    if (mode === 'closed' || (moving && angle > Math.PI / 4)) guide.set(1,.085,.095);
    else if (moving) guide.set(1,.62,.09);
    else guide.set(.08,1,.88);
    lamps.color.setRGB(guide.x,guide.y,guide.z,T.SRGBColorSpace);
    if (angle === last) return;
    last = angle;
    for (const move of hinges) move(angle);
  };
}
