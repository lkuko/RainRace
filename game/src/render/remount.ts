import * as T from 'three';
import { clamp, lerp, smooth } from '../core/math';

// Positions are in metres in the bike's *upright* frame. Mirror an entire
// move across X for a left-side pickup. The hips, wrists and boots drive it.
// Elbows and knees follow from the lengths of the two adjoining bones.
const V = T.Vector3,
  M = T.Matrix4;
const pelvis = new V(0, 1.009, 0.107);
const x = new V(),
  y = new V(),
  z = new V(),
  offset = new V();
const basis = new M(),
  turn = new M();
const angles = new T.Euler(),
  rotation = new T.Quaternion(),
  startRot = new T.Quaternion();

function pin(out: T.Matrix4, pivot: T.Vector3, to: T.Vector3) {
  offset.copy(pivot).applyMatrix4(out).negate().add(to);
  out.setPosition(offset);
}

function bone(v: T.Vector3, normal: T.Vector3) {
  x.copy(v).normalize();
  y.crossVectors(normal, x);
  return new M().makeBasis(x, y, normal).transpose();
}

function limb(side: number, arm: boolean) {
  const root = arm ? new V(side * 0.184, 1.365, -0.062) : new V(side * 0.111, 1.009, 0.107);
  const hinge = arm ? new V(side * 0.339, 1.24, 0.032) : new V(side * 0.193, 0.772, -0.181);
  const tip = arm ? new V(side * 0.369, 1.056, -0.327) : new V(side * 0.205, 0.44, 0.091);
  const a = hinge.clone().sub(root),
    b = tip.clone().sub(hinge);
  const normal = b.clone().cross(a).normalize();
  const bend = normal.clone().cross(tip.clone().sub(root)).normalize();
  return {
    side,
    arm,
    root,
    hinge,
    tip,
    bend,
    index: (side < 0 ? 5 : 0) + (arm ? 3 : 0),
    upper: bone(a, normal),
    lower: bone(b, normal),
    u: a.length(),
    l: b.length(),
  };
}

const limbs = [limb(1, false), limb(1, true), limb(-1, false), limb(-1, true)];
const origin = new V(),
  target = new V(),
  pole = new V();

// The cosine rule locates the hinge on a circle around the shoulder-to-
// wrist (or hip-to-ankle) line. The pole chooses a point on the circle,
// so the bend and the twist of each rigid piece remain consistent.
function solve(link: (typeof limbs)[number], joints: T.Matrix4[]) {
  const { index, u, l } = link;
  const upper = joints[index],
    lower = joints[index + 1];
  x.subVectors(target, origin);
  // Ease into full extension. A hard stop can snap a straight elbow when
  // the torso is still accelerating away from the planted hand.
  const limit = u + l,
    left = limit - x.length();
  const d = Math.max(
    Math.abs(u - l) + 0.002,
    limit - (left > 0.035 ? left : 0.035 * Math.exp(left / 0.035 - 1)),
  );
  x.normalize();
  z.crossVectors(x, pole).normalize();
  y.crossVectors(z, x);
  basis.makeBasis(x, y, z);
  const reach = (u * u - l * l + d * d) / (2 * d);
  const height = Math.sqrt(Math.max(0, u * u - reach * reach));
  upper
    .copy(basis)
    .multiply(turn.makeRotationZ(Math.atan2(height, reach)))
    .multiply(link.upper);
  lower
    .copy(basis)
    .multiply(turn.makeRotationZ(Math.atan2(-height, d - reach)))
    .multiply(link.lower);
  pin(upper, link.root, origin);
  origin.addScaledVector(x, reach).addScaledVector(y, height);
  pin(lower, link.hinge, origin);
  target
    .copy(origin)
    .addScaledVector(x, d - reach)
    .addScaledVector(y, -height);
}

// Timed landmarks (phase, X, Y, Z, pitch, yaw, roll). Shape-preserving
// Hermite interpolation passes smoothly through a swing but never overshoots
// a planted boot, the apex of the vault or the saddle.
type Key = [number, number, number, number, number, number, number];
const crouch: Key = [0.34, 1.42, 0.44, 0.16, -0.44, 1.21, 0.02];
const seated: Key = [0.86, 0, pelvis.y, pelvis.z, 0, 0, 0];
const step: Key[] = [
  crouch,
  [0.47, 1.18, 0.59, 0.17, -0.35, 1.05, 0.06],
  [0.61, 0.51, 0.81, 0.2, -0.07, 0.47, 0.13],
  [0.67, 0.37, 0.89, 0.2, -0.1, 0.27, 0.08],
  [0.76, 0.17, 1.145, 0.13, -0.34, 0.16, -0.17],
  seated,
];
const flip: Key[] = [
  crouch,
  [0.42, 1.21, 0.65, 0.16, -0.45, 1.05, 0],
  [0.5, 0.8, 1.09, 0.13, -0.7, 0.78, 0.07],
  [0.56, 0.57, 1.49, 0.12, -1.13, 0.88, 0.02],
  [0.63, 0.25, 1.73, 0.12, -1.43, 0.94, -0.49],
  [0.71, 0.04, 1.55, 0.09, -1.06, 0.44, -0.66],
  [0.79, -0.04, 1.23, 0.1, -0.5, -0.1, -0.14],
  seated,
];
const brace: Key = [0.34, 1.46, 0.077, -0.03, 0, 0.91, 0];
const trail: Key = [0.34, 1.62, 0.077, 0.46, 0, 1.18, 0];
const peg: Key = [0.89, 0.205, 0.44, 0.091, 0, 0, 0];
const plant: Key[] = [
  brace,
  [0.46, 1.46, 0.077, -0.03, 0, 0.91, 0],
  [0.54, 0.84, 0.2, 0.02, -0.2, 0.46, 0],
  [0.66, 0.233, 0.44, 0.091, 0, 0, 0],
  peg,
];
const swing: Key[] = [
  trail,
  [0.41, 1.22, 0.19, 0.56, -0.21, 0.89, 0],
  [0.49, 0.74, 0.077, 0.44, 0, 0.47, 0],
  [0.6, 0.74, 0.077, 0.44, 0, 0.47, 0],
  [0.64, 0.63, 0.14, 0.45, -0.22, 0.29, 0],
  [0.7, 0.5, 0.68, 0.78, -0.92, 0.46, 0.2],
  [0.755, 0.12, 1.32, 0.84, -0.72, 0.16, 0.38],
  [0.81, -0.42, 0.93, 0.588, -0.62, -0.49, 0.16],
  [0.89, -0.205, 0.44, 0.091, 0, 0, 0],
];
const kickOff: Key[] = [
  brace,
  [0.42, 1.46, 0.077, -0.03, 0, 0.91, 0],
  [0.54, 1.19, 0.81, 0.42, -0.87, 0.76, 0.41],
  [0.65, 0.84, 1.405, 0.65, -1.14, 0.24, 0.84],
  [0.75, 0.67, 1.09, 0.24, -0.77, -0.3, 0.32],
  peg,
];
const scissor: Key[] = [
  trail,
  [0.45, 1.37, 0.46, 0.67, -0.7, 0.88, 0],
  [0.55, 0.87, 1.61, 0.92, -1.29, 0.84, 0.48],
  [0.65, -0.239, 2.18, 0.645, -1.73, -0.36, 0.8],
  [0.73, -0.77, 1.56, 0.53, -1.08, -0.82, 0.49],
  [0.82, -0.455, 0.76, 0.25, -0.46, -0.41, 0.19],
  [0.89, -0.205, 0.44, 0.091, 0, 0, 0],
];

function tangent(a: number, b: number) {
  return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
}

function sample(keys: Key[], phase: number, side: number) {
  let i = 0;
  while (i + 2 < keys.length && phase > keys[i + 1][0]) i++;
  const a = keys[i - 1],
    b = keys[i],
    c = keys[i + 1],
    d = keys[i + 2];
  const width = c[0] - b[0],
    u = clamp((phase - b[0]) / width, 0, 1);
  const f = (k: number) => {
    const slope = (c[k] - b[k]) / width;
    const v0 = a ? tangent(slope, (b[k] - a[k]) / (b[0] - a[0])) : 0;
    const v1 = d ? tangent(slope, (d[k] - c[k]) / (d[0] - c[0])) : 0;
    return lerp(b[k], c[k], u * u * (3 - 2 * u)) + width * u * (1 - u) * lerp(v0, -v1, u);
  };
  target.set(side * f(1), f(2), f(3));
  rotation.setFromEuler(angles.set(f(4), side * f(5), side * f(6), 'YXZ'));
}

const road = new M(),
  bike = new M(),
  prone = new M(),
  fold = new M();
const start = new V(),
  direction = new V();

export function remount(
  body: T.Matrix4,
  joints: T.Matrix4[],
  compression: T.Vector2,
  p: number,
  vault: boolean,
  release: number,
  side: number,
  tilt: number,
  clearance: number,
) {
  // Solve in road space, including the rise of the wheel hubs as a tilted
  // bike rests on its guards. Put every matrix back in mesh space for the
  // existing single draw. No part depends on a previous rendered frame.
  road.makeRotationZ(-tilt).setPosition(0, clearance * smooth(0, 0.1, Math.abs(tilt)), 0);
  bike.copy(road).invert();
  prone.multiplyMatrices(road, body);
  const load = lerp(compression.x, compression.y, smooth(-0.74, 0.74, pelvis.z));
  if (p > 0) {
    sample(vault ? flip : step, p, side);
    start.copy(pelvis).applyMatrix4(prone);
    target.lerp(start, 1 - smooth(0.025, 0.33, p));
    target.y += 0.105 * smooth(0.04, 0.21, p) * smooth(0.33, 0.21, p) - load;
    rotation.slerp(startRot.setFromRotationMatrix(prone), 1 - smooth(0, 0.285, p));
    body.makeRotationFromQuaternion(rotation).multiply(turn.makeRotationX(-1.25 * load));
    pin(body, pelvis, target);
  }

  for (const link of limbs) {
    const { index, arm, root, tip } = link;
    const near = link.side === side;
    // The release and the first frame of the push share the same fold.
    if (arm) fold.makeRotationZ(-0.56 * link.side * release);
    else fold.makeRotationX(-(near ? 0.62 : 0.34) * release);
    pin(fold, root, root);
    if (p <= 0) {
      joints[index].multiplyMatrices(body, fold);
      joints[index + 1].copy(joints[index]);
      if (!arm) joints[index + 2].copy(joints[index]);
      continue;
    }
    fold.premultiply(prone);
    origin.copy(root).applyMatrix4(body);
    start.copy(tip).applyMatrix4(fold);
    if (arm) {
      target.copy(tip);
      target.y -= lerp(compression.x, compression.y, smooth(-0.74, 0.74, tip.z));
      target.applyMatrix4(road);
      if (!near) {
        // Pull on the tail with the free hand, then sweep it to the far grip.
        const reach = smooth(vault ? 0.425 : 0.5, vault ? 0.65 : 0.76, p);
        target.lerp(direction.set(0.09 * side, 0.92, 0.48).applyMatrix4(road), 1 - reach);
        target.y += 0.26 * Math.sin(Math.PI * reach);
      }
      target.lerp(start, 1 - smooth(0, 0.32, p));
      if (near) target.y = lerp(target.y, 0.077, smooth(0, 0.09, p) * smooth(0.315, 0.19, p));
      pole.set(link.side * 0.83, near ? 0.06 : 0.52, 0.58);
    } else {
      sample(vault ? (near ? kickOff : scissor) : near ? plant : swing, p, side);
      target.lerp(start, 1 - smooth(0.015, 0.31, p));
      rotation.slerp(startRot.setFromRotationMatrix(fold), 1 - smooth(0, 0.25, p));
      pole.set(link.side * 0.34, 0, -1);
    }
    pole.applyAxisAngle(y.set(0, 1, 0), side * 1.12 * smooth(vault ? 0.6 : 0.7, 0.34, p));
    if (!arm && !near) {
      // Once the ankle is behind the hip, lead with the knee above the
      // tail. A forward pole here would flip as the boot passes the seat.
      const sweep = vault
        ? smooth(0.38, 0.52, p) * smooth(0.72, 0.58, p)
        : smooth(0.57, 0.72, p) * smooth(0.84, 0.76, p);
      pole.y += 1.4 * sweep;
      if (!vault) pole.x += 0.86 * side * smooth(0.54, 0.66, p) * smooth(0.76, 0.66, p);
    }
    pole.lerp(direction.copy(link.bend).transformDirection(fold), 1 - smooth(0, 0.26, p));
    if (arm && near) pole.z += 0.65 * smooth(0, 0.12, p) * smooth(0.3, 0.16, p);
    pole.lerp(link.bend, smooth(0.74, 0.9, p));
    solve(link, joints);
    if (!arm) {
      const boot = joints[index + 2].makeRotationFromQuaternion(rotation);
      pin(boot, tip, target);
      boot.premultiply(bike);
    }
    joints[index].premultiply(bike);
    joints[index + 1].premultiply(bike);
  }
  if (p > 0) body.premultiply(bike);
}
