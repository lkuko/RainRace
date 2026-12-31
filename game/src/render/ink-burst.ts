import * as T from 'three';
import { smooth } from '../core/math';
import { SEAT_CONTACT, type FallState } from '../race/fall';

// A print layer just behind the action. Testing against the scene depth
// keeps the helmet, paintwork, boots and tyre silhouettes completely clear.
export function inkBurst(scene:T.Scene) {
  const uniforms = {
    depth: {value: 0},
    aspect: {value: 1},
    sweep: {value: 0},
    strength: {value: 0},
    hit: {value: 0},
  };
  const plate = new T.Mesh(new T.PlaneGeometry(2, 2),new T.ShaderMaterial({
    transparent:true, depthWrite:false, uniforms,
    vertexShader: `
      varying vec2 p;
      uniform float depth, aspect;
      void main() {
        p = position.xy * vec2(max(1., aspect), max(1., 1./aspect));
        gl_Position = vec4(position.xy, depth, 1.);
      }
    `,
    fragmentShader: `
      uniform float sweep, strength, hit;
      varying vec2 p;
      float hash(float x) {
        return fract(sin(x*31.435) * 1082.23);
      }
      void main() {
        // Two overlapping dry brushes. Uneven fibre lengths at the
        // shoulders, hard cut-ins and screen-printed dots on the shadow side.
        vec2 q = p - vec2(0.,.12);
        q.y -= q.x*.235;
        float bristle = hash(floor(q.y*146.));
        float tuft = hash(floor(q.y*19.));
        float radius = length(q * vec2(.87,1.25));
        float edge = abs(q.y) + abs(q.x)*.16;
        float bound = .62 + .17*tuft + .08*bristle;
        float core = 1. - smoothstep(bound-.08,bound,edge);
        float paint = core * (1. - smoothstep(.72,1.12,abs(q.x)*.77+.2*bristle+.07*tuft));
        paint *= 1.-smoothstep(-.1,.1, q.x + 1.42 - 3.1*sweep + .19*tuft + .09*bristle);
        float s = dot(p,p);
        float angle = atan(p.y,p.x);
        float flare = pow(abs(sin(9.*angle+.6*sin(13.*angle))),12.);
        float sun = 1.-smoothstep(.14,.21,length(p)-.44*flare);
        float blast = hit * (sun + .95*(1.-smoothstep(.08,.7,s)));
        float dots = length(fract(mat2(.87,.5,-.5,.87)*q*52.)-.5);
        float grain = 1.-smoothstep(.12,.21,dots - min(radius*.19,.21));
        vec3 ink = vec3(.035,.04,.075);
        vec3 paper = mix(vec3(1.,.35,.04),vec3(1.,.85,.13),1.-smoothstep(.05,.98,radius));
        paper *= 1.-.24*grain*smoothstep(.2,.8,radius);
        paper = mix(paper,vec3(1.,.975,.8),clamp(blast,0.,1.));
        vec3 col = mix(ink,paper,clamp(paint+blast,0.,1.));
        gl_FragColor = vec4(col,strength * (.54+.42*max(paint,min(blast,1.))));
      }
    `,
  }));
  plate.name = 'Vault ink';
  plate.frustumCulled = false;
  plate.renderOrder = -1;
  scene.add(plate);
  plate.visible = false;
  return {
    hide() { plate.visible = false; },
    draw(camera:T.PerspectiveCamera, focus:T.Vector3, fall:FallState, steady:boolean) {
      const p=fall.rise;
      plate.visible = fall.vault && p > .36;
      if (!plate.visible) return;
      const range=camera.position.distanceTo(focus)+1.25;
      const m = camera.projectionMatrix.elements;
      uniforms.depth.value = -m[10] + m[14]/range;
      uniforms.aspect.value = camera.aspect;
      uniforms.sweep.value = steady ? 1 : smooth(.39,.59,p);
      uniforms.hit.value = steady ? 0 : smooth(.84,SEAT_CONTACT,p)*smooth(.99,.9,p);
      uniforms.strength.value = smooth(.36,.51,p) * (steady ? .68 : 1) * (1-.65*smooth(.71,.837,p)) + .62 * uniforms.hit.value;
    }
  };
}
