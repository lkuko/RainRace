import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeAttributes, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { smooth } from '../core/math';
import { WHEELBASE } from '../sim/bike';
import { V6_FRONT, V6_REAR } from './rider-motion';
import url from './rider-v6.glb?url';

const V = T.Vector3;
const names = ['Head', 'Body', 'Arms', 'Legs', 'Boots', 'Helmet', 'Frame', 'Front', 'Rear'] as const;
type Part = typeof names[number];

// Bind the authored racing crouch to the upright dirt-bike rig used by
// remount.ts. The raised handlebars and forward pegs require different
// wrist and ankle positions. Only scale along a bone, not across the suit.
function pin(matrix: T.Matrix4, from: T.Vector3, to: T.Vector3) {
  return matrix.setPosition(to.clone().sub(from.clone().applyMatrix4(matrix)));
}
function bone(a: T.Vector3, b: T.Vector3, start: T.Vector3, end: T.Vector3) {
  const axis = b.clone().sub(a), span = end.clone().sub(start);
  const scale = span.length() / axis.length();
  const basis = new T.Quaternion().setFromUnitVectors(new V(0, 1, 0), axis.normalize());
  const align = new T.Quaternion().setFromUnitVectors(axis, span.normalize());
  const stretch = new T.Matrix4().makeRotationFromQuaternion(basis).scale(new V(1, scale, 1))
    .multiply(new T.Matrix4().makeRotationFromQuaternion(basis.invert()));
  return pin(new T.Matrix4().makeRotationFromQuaternion(align).multiply(stretch), a, start);
}
const torso = pin(new T.Matrix4().makeRotationX(.36), new V(0, .92, .31), new V(0, 1.009, .107));
const head = pin(new T.Matrix4().makeRotationX(.17), new V(0, 1.325, -.166), new V(0, 1.622, -.172));
function side(sign: number) {
  const point = (x: number, y: number, z: number) => new V(sign * x, y, z);
  const hip = point(.111, .92, .31), knee = point(.246, .725, .064), ankle = point(.25, .44, .272);
  const shoulder = point(.19, 1.212, .019), elbow = point(.275, 1.016, -.06), hand = point(.31, .952, -.38);
  const kneeOut = point(.193, .772, -.181), ankleOut = point(.205, .44, .091), elbowOut = point(.339, 1.24, .032);
  return [
    bone(hip, knee, point(.111, 1.009, .107), kneeOut),
    bone(knee, ankle, kneeOut, ankleOut),
    pin(new T.Matrix4().makeRotationX(.40), ankle, ankleOut),
    bone(shoulder, elbow, point(.184, 1.365, -.062), elbowOut),
    bone(elbow, hand, elbowOut, point(.369, 1.056, -.327)),
  ];
}
const left = side(-1), right = side(1);
const normals = new Map([torso, head, ...left, ...right].map(b => [b, new T.Matrix3().getNormalMatrix(b)] as const));

function prepare(part: Part, g: T.BufferGeometry) {
  const pos = g.getAttribute('position'), normal = g.getAttribute('normal');
  const tint = g.getAttribute('color'), finish = g.getAttribute('_finish');
  if (!g.index || !(pos instanceof T.BufferAttribute) || !(normal instanceof T.BufferAttribute)
    || !tint || !finish) throw Error('Incomplete rider mesh ' + part);
  const color = new T.BufferAttribute(new Float32Array(pos.count * 3), 3);
  const hub = new T.BufferAttribute(new Float32Array(pos.count * 3), 3);
  const mask = new T.BufferAttribute(new Uint8Array(pos.count * 4), 4);
  const frame = part === 'Frame' || part === 'Front' || part === 'Rear';
  const tucked = { position: pos, normal };
  const position = frame ? pos : pos.clone(), facing = frame ? normal : normal.clone();
  const p = new V(), n = new V(), q = new V(), axis = new V();
  for (let i = 0; i < pos.count; i++) {
    color.setXYZ(i, tint.getX(i), tint.getY(i), tint.getZ(i));
    const channel = finish.getX(i);
    if (channel) mask.array[i * 4 + channel - 1] = 1;
    if (frame) {
      if (part !== 'Frame') {
        const front = part === 'Front';
        const radius = front ? V6_FRONT : V6_REAR;
        hub.setXYZ(i, radius, (front ? -1 : 1) * WHEELBASE / 2, 1 / radius);
      }
      continue;
    }
    p.fromBufferAttribute(pos, i);
    n.fromBufferAttribute(normal, i);
    const bones = p.x < 0 ? left : right;
    let bind = part === 'Body' ? torso : head, parent = torso;
    let weight = 1;
    if (part === 'Arms') {
      // The sleeves and trousers are continuous surfaces. Weight the
      // vertices around each hinge instead of tearing them at the seam.
      const forearm = smooth(-.14, -.27, p.z + .72 * (p.y - 1.15));
      const segment = forearm > 0 ? 1 : 0;
      bind = bones[3 + segment];
      if (segment) parent = bones[3];
      weight = segment ? forearm : smooth(1.27, 1.13, p.y);
      hub.setXYZ(i, segment, 1 - weight, -2);
    } else if (part === 'Legs' || part === 'Boots') {
      const shin = smooth(.81, .635, p.y);
      const segment = part === 'Boots' && p.y < .56 ? 2 : shin > 0 ? 1 : 0;
      bind = bones[segment];
      if (segment) parent = bones[segment - 1];
      // The two trouser panels overlap at the centre seam. Anchor that
      // strip to the pelvis so a kick never pulls the opposite leg with it.
      weight = segment === 2 ? smooth(.56, .422, p.y) : segment ? shin
        : smooth(.965, .817, p.y) * smooth(.01, .04, Math.abs(p.x));
      if (!segment && !weight) hub.setXYZ(i, 0, 0, -1);
      else hub.setXYZ(i, segment, 1 - weight, -3);
    } else hub.setXYZ(i, 0, 0, -1);
    q.copy(p).applyMatrix4(parent).lerp(p.applyMatrix4(bind), weight);
    axis.copy(n).applyNormalMatrix(normals.get(parent)!).lerp(n.applyNormalMatrix(normals.get(bind)!), weight).normalize();
    position.setXYZ(i, q.x, q.y, q.z);
    facing.setXYZ(i, axis.x, axis.y, axis.z);
  }
  const geometry = new T.BufferGeometry().setIndex(g.index).setAttribute('position', position)
    .setAttribute('normal', facing).setAttribute('color', color).setAttribute('hub', hub).setAttribute('finishMask', mask);
  return { geometry, tucked };
}

export async function parseRider(bytes: ArrayBuffer) {
  const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes, '');
  const parts = new Map<Part, ReturnType<typeof prepare>>();
  for (const name of names) {
    const mesh = scene.getObjectByName(name);
    if (!(mesh instanceof T.Mesh)) throw Error('Missing rider part ' + name);
    parts.set(name, prepare(name, mesh.geometry));
  }
  const part = (name: Part) => parts.get(name)!;
  return {
    shell: () => part('Helmet').geometry.clone().translate(0, -1.622, .172),
    assemble(bib: T.BufferGeometry, classic?: T.BufferGeometry) {
      const body = [part('Body'), part('Legs'), part('Boots'), part('Arms')];
      const bike = classic ? [classic] : [part('Frame').geometry, part('Front').geometry, part('Rear').geometry];
      const bare = part('Head'), helmet = part('Helmet');
      const geometry = mergeGeometries([bare.geometry, ...body.map(p => p.geometry), bib, ...bike, helmet.geometry]);
      if (!classic) {
        const badge = bib.clone().applyMatrix4(torso.clone().invert());
        const riding = [bare.tucked, ...body.map(p => p.tucked), badge.attributes, ...bike.map(g => g.attributes), helmet.tucked];
        geometry.setAttribute('tucked', mergeAttributes(riding.map(g => g.position as T.BufferAttribute)));
        geometry.setAttribute('tuckNormal', mergeAttributes(riding.map(g => g.normal as T.BufferAttribute)));
      }
      geometry.name = classic ? 'Classic + V6 rider' : 'V6 Sport';
      return { geometry, headCount: bare.geometry.index!.count, helmetCount: helmet.geometry.index!.count };
    },
  };
}

export type RiderKit = Awaited<ReturnType<typeof parseRider>>;

export async function loadRider() {
  const response = await fetch(url);
  if (!response.ok) throw Error('Rider HTTP ' + response.status);
  return parseRider(await response.arrayBuffer());
}
