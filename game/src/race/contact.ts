import { clamp, smooth } from '../core/math';
import { COM_H, SAG, SCENERY_INSET, WHEELBASE, type Bike } from '../sim/bike';
import { ridingPose } from '../sim/pose';
import { shareDeck } from './neon-junctions';

// A 2.2 m long capsule aligned with the chassis, wide enough for the bars
// but still allowing bikes in adjacent lines to pass one another.
const HALF = WHEELBASE / 2 - 0.09;
const WIDTH = 0.9;
const REACH = 2 * HALF + WIDTH;
const SCENERY_RADIUS = WIDTH / 2 - SCENERY_INSET;

/** The beam spans only one side. Test the rider's height in the same
 * tyre-level frame as the model, including suspension lift and road camber. */
export function hitsBar(b: Bike) {
  const c = b.course;
  for (const { s, tip, side, post, clearance } of c.bars) {
    const along = Math.abs(b.proj.s - s);
    const across = b.proj.d * side;
    const postReach = .29 + SCENERY_RADIUS;
    if (along > WHEELBASE / 2 || across < Math.abs(tip) - SCENERY_RADIUS || across > Math.abs(post) + postReach) continue;
    const { ground, lift } = ridingPose(c, b.proj.s, b.proj.d, b.yaw, b.y, b.pitch, b.gF, b.gR);
    const underside = c.surface(s, 0) + clearance;
    const base = ground + lift;
    // The rider braces against the lean, as in the chase model. Check both
    // the low footing and the outward reach of the helmet at the upright.
    const cos = Math.cos(b.roll), sin = Math.sin(b.roll);
    const brace = 0.26 * b.roll;
    const head = side * (1.6 * sin - brace * cos);
    const gap = Math.abs(post) - across;
    if (Math.abs(gap) <= postReach && base <= underside + 0.71) return true;
    if (gap <= head + 0.31 - SCENERY_INSET && base <= underside + 0.71) return true;
    const top = base + 1.6 * cos + 0.19 + brace * sin;
    if (top >= underside && base <= underside + 0.3) return true;
  }
  return false;
}

/** Test the chassis in each rock's local frame, even on tight bends. */
export function hitsRock(b: Bike) {
  const c = b.course;
  for (const rock of c.rocks) {
    const length = rock.len / 2 + SCENERY_RADIUS;
    const width = rock.width + SCENERY_RADIUS;
    const reach = Math.max(length, width) + HALF;
    const dx = rock.x - b.x, dz = rock.z - b.z;
    if (Math.abs(dx) > reach || Math.abs(dz) > reach) continue;
    // In the ellipse's unit circle, find the nearest point on the bike axis.
    const angle = rock.yaw - b.yaw;
    const cos = Math.cos(rock.yaw), sin = Math.sin(rock.yaw);
    const ds = (-dx * sin - dz * cos) / length;
    const dd = (dx * cos - dz * sin) / width;
    const along = Math.cos(angle) / length, across = Math.sin(angle) / width;
    const t = clamp((ds * along + dd * across) / (along * along + across * across), -HALF, HALF);
    if ((ds - t * along) ** 2 + (dd - t * across) ** 2 > 1) continue;
    const bottom = b.y - COM_H - SAG - HALF * Math.abs(Math.sin(b.pitch));
    if (bottom <= c.surface(rock.s, rock.d) + rock.h) return true;
  }
  return false;
}

function push(b: Bike, nx: number, nz: number, correction: number, impulse: number, loss: number) {
  b.x += nx * correction;
  b.z += nz * correction;
  b.vx = (b.vx + nx * impulse) * (1 - loss);
  b.vz = (b.vz + nz * impulse) * (1 - loss);
  const sin = Math.sin(b.yaw),
    cos = Math.cos(b.yaw);
  b.vT = -sin * b.vx - cos * b.vz;
  b.vL = cos * b.vx - sin * b.vz;
  b.speed = Math.hypot(b.vx, b.vy, b.vz);
  b.wobble = Math.max(b.wobble, loss * 4);
  // Session and Rider still own gate crossings. Don't advance their timing
  // cursors here or a push over the finish line could skip the final gate.
  b.course.project(b.x, b.z, b.proj.i, b.proj, 3);
}

export function resolveContact(a: Bike, b: Bike) {
  const dx = b.x - a.x,
    dz = b.z - a.z;
  if (dx * dx + dz * dz > REACH * REACH || Math.abs(b.y - a.y) > 1.15 || !shareDeck(a, b)) return null;

  // Closest points of the two finite centre lines. Project the clipped
  // endpoint back onto the opposite line, including parallel side contacts.
  const ax = -Math.sin(a.yaw),
    az = -Math.cos(a.yaw);
  const bx = -Math.sin(b.yaw),
    bz = -Math.cos(b.yaw);
  const ab = ax * bx + az * bz,
    da = dx * ax + dz * az,
    db = dx * bx + dz * bz;
  const determinant = 1 - ab * ab;
  let u = determinant < 1e-7 ? 0 : clamp((da - ab * db) / determinant, -HALF, HALF);
  const v = clamp(u * ab - db, -HALF, HALF);
  u = clamp(da + v * ab, -HALF, HALF);
  const x = dx + v * bx - u * ax,
    z = dz + v * bz - u * az;
  const gap = Math.hypot(x, z);
  if (gap >= WIDTH) return null;

  // If immunity expires while two bikes overlap, separate them sideways.
  const side = Math.sign(-az * dx + ax * dz) || 1;
  const nx = gap > 1e-5 ? x / gap : -az * side;
  const nz = gap > 1e-5 ? z / gap : ax * side;
  const correction = (WIDTH - gap + 0.002) * 0.5;
  const closing = Math.max(0, (a.vx - b.vx) * nx + (a.vz - b.vz) * nz);
  // A glancing brush dissipates some speed and transfers momentum. At the
  // same closing speed a lateral blow is harder to balance than a rear tap.
  const along = (Math.abs(nx * ax + nz * az) + Math.abs(nx * bx + nz * bz)) * 0.5;
  const atSpeed = smooth(7, 16, Math.max(a.speed, b.speed));
  const threshold = 4.1 + 1.6 * along - 1.35 * atSpeed * (1 - along);
  const strength = smooth(0.1, threshold, closing);
  const impulse = closing * 0.6;
  const loss = 0.11 * strength;
  push(a, -nx, -nz, correction, impulse, loss);
  push(b, nx, nz, correction, impulse, loss);
  if (closing < 0.2) return null;
  return { side: -side, strength, severe: closing >= threshold };
}
