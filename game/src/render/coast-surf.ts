import * as T from 'three';
import type { Course } from '../world/course';
import { shoreline } from './coast-bank';

// The shoal follows the actual land/sea intersection. Build it once and
// advect the broken crests in the shader, sharing the sea's weather clock.
export function addSurf(sea: T.Mesh<T.PlaneGeometry, T.ShaderMaterial>, course: Course) {
  const positions: number[] = [], uv: number[] = [], indices: number[] = [];
  const point = new T.Vector3();
  for (let s = 0; s < course.n; s++) {
    const m = s - course.startS, edge = shoreline(m);
    for (const across of [-1.8, 12]) {
      course.pointAt(s, -edge - across, point);
      positions.push(point.x, .038, point.z);
      uv.push(m, across);
    }
    const i = 2 * s;
    if (i) indices.push(i - 2, i, i - 1, i - 1, i, i + 1);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  sea.updateMatrix();
  geo.applyMatrix4(sea.matrix.clone().invert());
  const surf = new T.Mesh(geo, new T.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: sea.material.uniforms,
    vertexShader: `
      varying vec2 shore;
      varying vec3 world;
      void main(){
        shore=uv;
        world=(modelMatrix*vec4(position,1.)).xyz;
        gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
      }`,
    fragmentShader: `
      varying vec2 shore;
      varying vec3 world;
      uniform sampler2D noiseTex;
      uniform float time,storm,night,dusk;
      void main(){
        vec2 p=world.xz;
        vec4 broken=texture2D(noiseTex,p*.063+time*vec2(.004,-.007));
        vec4 fleck=texture2D(noiseTex,p*.19+time*vec2(-.016,.014));
        float swell=texture2D(noiseTex,p*.025+time*.004).r;
        float d=shore.y+(swell-.5)*3.6+(broken.r-.5)*1.65;
        float crest=sin(d*1.72+time*(1.65+.55*storm)+shore.x*.13+(broken.a-.5)*1.5);
        float froth=smoothstep(.14,.81,crest*.49+fleck.a*.54+broken.r*.98-.67+.23*storm);
        float wash=1.-smoothstep(.6,2.9+storm,d);
        float foam=clamp((.3+.9*fleck.r)*wash+froth*(1.-smoothstep(1.,9.,d)),0.,1.);
        vec3 tint=mix(vec3(.083,.5,.49),vec3(.13,.32,.36),storm);
        vec3 col=mix(tint,vec3(.89,.96,.93),foam);
        col*=vec3(1.)-night*vec3(.87,.75,.67)-dusk*vec3(.09,.32,.39);
        float fade=(1.-smoothstep(35.,150.-40.*storm,distance(world,cameraPosition)))
          *(1.-smoothstep(4.,12.,shore.y));
        gl_FragColor=vec4(col,(.22+.73*foam)*fade);
      }`,
  }));
  surf.name = 'Shore break';
  sea.add(surf);
}
