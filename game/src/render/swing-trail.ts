import * as T from 'three';
import { smooth } from '../core/math';
import { remount } from './remount';

const launch = 0.39,
  end = 0.85,
  segments = 32;
const up = new T.Vector3(0, 1, 0),
  roll = new T.Vector3(0, 0, 1);

// After push-off the leg solve is independent of the fallen pose. Sample
// the actual boot once, in the upright bike frame, so even the first frame
// after a hitch can show the entire stroke. The opposite pickup mirrors X.
function sampleSwing() {
  const joints = Array.from({ length: 10 }, () => new T.Matrix4());
  const body = new T.Matrix4(),
    load = new T.Vector2();
  return Array.from({ length: 93 }, (_, i) => {
    remount(body.identity(), joints, load, launch + ((end - launch) * i) / 92, true, 1, 1, 0, 0);
    return new T.Vector3(-0.205, 0.44, 0.091).applyMatrix4(joints[7]);
  });
}
const swing = sampleSwing();

function heel(point: T.Vector3, phase: number, side: number, skid: number) {
  const t = ((phase - launch) / (end - launch)) * (swing.length - 1);
  const i = Math.min(swing.length - 2, Math.floor(Math.max(0, t)));
  point.lerpVectors(swing[i], swing[i + 1], t - i);
  point.x *= side;
  return point.applyAxisAngle(up, skid * smooth(0.87, 0.35, phase));
}

export class SwingTrail {
  private readonly points = Array.from({ length: segments + 1 }, () => new T.Vector3());
  private readonly rotation = new T.Quaternion();
  private readonly offset = new T.Vector3();
  private readonly mesh;

  constructor(scene: T.Scene) {
    // Two strokes on one camera-facing strip. The centre line is 3D and
    // depth tested, so the rider naturally occludes the far side of the arc.
    const strip = new T.PlaneGeometry(1, 1, segments, 1);
    const material = new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      forceSinglePass: true,
      uniforms: { strength: { value: 0 } },
      vertexShader: `
        varying vec2 brush;
        void main() {
          brush = uv;
          vec4 p = modelViewMatrix * vec4(position, 1.);
          vec3 edge = cross(normalMatrix * normal, p.xyz);
          p.xyz += edge * inversesqrt(max(.0001, dot(edge, edge))) * (.18 * (uv.y - .5));
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: `
        varying vec2 brush;
        uniform float strength;
        void main() {
          float x = brush.x, y = brush.y;
          float aa = max(.005, .55 * fwidth(y));
          float taper = x * (1. - smoothstep(.72, 1., x));
          float d = abs(y - .49);
          float paint = 1. - smoothstep(.22*taper-aa, .22*taper+aa, d);
          float core = 1. - smoothstep(.08*taper-aa, .08*taper+aa, d);
          float split = abs(y - .49 - .29 * sin(x * 3.14159));
          float hair = 1. - smoothstep(.062*taper-aa, .062*taper+aa, split);
          vec3 ink = mix(vec3(1.,.32,.025), vec3(1.,.88,.06), smoothstep(.06,.65,x));
          ink = mix(ink, vec3(1.,.98,.81), max(core,hair));
          gl_FragColor = vec4(ink, strength * max(paint,hair) * smoothstep(0.,.16,taper));
        }`,
    });
    this.mesh = new T.Mesh(strip, material);
    this.mesh.name = 'Boot sweep';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.reset();
    scene.add(this.mesh);
  }

  reset() {
    this.mesh.visible = false;
  }

  draw(root: T.Mesh, joints: T.Matrix4[], side: number, rise: number, skid = 0, tilt = 0) {
    if (rise <= launch || rise >= end) return this.reset();
    const { mesh, points, rotation, offset } = this;
    mesh.visible = true;
    mesh.material.uniforms.strength.value = smooth(launch, 0.5, rise) * smooth(end, 0.77, rise);
    // Undo the chassis roll and yaw. Each point then follows the heading
    // of the chassis when the heel passed through that point.
    mesh.quaternion
      .setFromRotationMatrix(root.matrix)
      .multiply(rotation.setFromAxisAngle(roll, tilt))
      .multiply(rotation.setFromAxisAngle(up, -skid * smooth(0.87, 0.35, rise)));
    const length = Math.min(0.187, rise - launch);
    for (let i = 0; i <= segments; i++) heel(points[i], rise - length * (1 - i / segments), side, skid);
    mesh.position
      .set(-side * 0.205, 0.44, 0.091)
      .applyMatrix4(joints[side > 0 ? 7 : 2])
      .applyMatrix4(root.matrix)
      .sub(offset.copy(points[segments]).applyQuaternion(mesh.quaternion));
    const { position, normal } = mesh.geometry.attributes;
    for (let i = 0; i <= segments; i++) {
      const p = points[i];
      // The strip's normal attribute carries the tangent of its centre line.
      offset.subVectors(points[Math.min(i + 1, segments)], points[Math.max(i - 1, 0)]).normalize();
      for (let j = i; j < position.count; j += segments + 1) {
        position.setXYZ(j, p.x, p.y, p.z);
        normal.setXYZ(j, offset.x, offset.y, offset.z);
      }
    }
    position.needsUpdate = normal.needsUpdate = true;
  }
}
