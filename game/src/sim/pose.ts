import { wrapPi } from '../core/math';
import { COM_H, KICK, SAG, WHEELBASE, type Bike, type TrickId } from './bike';
import type { Course } from '../world/course';

/** Wheel-height frame shared by the live model and road-relative replays. */
export function ridingPose(
  course: Course, s: number, d: number, yaw: number,
  y = 0, pitch = 0, frontContact = true, rearContact = true, bridgeLift = 0,
) {
  const offset = wrapPi(course.yawAt(s) - yaw);
  const along = Math.cos(offset) * WHEELBASE / 2, across = Math.sin(offset) * WHEELBASE / 2;
  const front = course.surface(s + along, d + across, bridgeLift);
  const rear = course.surface(s - along, d - across, bridgeLift);
  // A rendered/interpolated wheel may already be past the lip while
  // its last physics contact still belongs to the takeoff deck.
  const gap = course.def.deckGap;
  if (gap) {
    const m = s - course.startS;
    if (m + along > gap.lip && m + along < gap.landing) frontContact = false;
    if (m - along > gap.lip && m - along < gap.landing) rearContact = false;
  }
  if (course.def.bascule && bridgeLift) {
    if (front < 0) frontContact = false;
    if (rear < 0) rearContact = false;
  }
  const ground = (front + rear) / 2, groundPitch = Math.atan2(front - rear, WHEELBASE);
  if (frontContact && rearContact) return { ground, groundPitch, lift: 0, pitch: groundPitch };

  // The model origin is at tyre level. With the springs extended, the
  // chassis sits one sag length higher above the wheels than at rest.
  const base = y - (COM_H + SAG) * Math.cos(pitch);
  const rise = Math.sin(pitch) * WHEELBASE / 2;
  if (!frontContact && !rearContact) {
    // Clear both tyres even on the frame just before ground contact.
    const lift = Math.max(base - ground, Math.abs(rise - (front - rear) / 2));
    return { ground, groundPitch, lift, pitch };
  }
  // Pivot around the loaded wheel as the other leaves or meets the road.
  const frontLift = frontContact ? 0 : Math.max(0, base + rise - front);
  const rearLift = rearContact ? 0 : Math.max(0, base - rise - rear);
  const lift = (frontLift + rearLift) / 2;
  return { ground, groundPitch, lift, pitch: Math.atan2(front + frontLift - rear - rearLift, WHEELBASE) };
}

/** Flat snapshot of everything the renderer needs, so live bikes, replays and ghosts share one path. */
export const POSE = { X: 0, Y: 1, Z: 2, YAW: 3, PITCH: 4, ROLL: 5, CF: 6, CR: 7, STEER: 8, WF: 9, WR: 10, VT: 11, VL: 12, LEAN: 13, THR: 14, BRK: 15, SLIDE: 16, TRICK: 17, HOLD: 18, AIR: 19, CRASH: 20, GF: 21, GR: 22, SPIN: 23, RPM: 24, SURF: 25, VY: 26, BOOST: 27, KICK: 28, FLINCH: 29, SHAKEN: 30 } as const;
export const POSE_N = 31;
export type Pose = Float32Array;
export const TRICKS: (TrickId | null)[] = [null, 'NO_HANDER', 'CAN_CAN', 'SUPERMAN', 'SEAT_GRAB', 'SPIN'];
export const SURFACES = ['PACKED', 'LOAM', 'LOOSE', 'GRAVEL', 'MUD', 'SAND', 'GRASS', 'ROCK', 'WATER', 'SCREE'] as const;

export function capture(b: Bike, o: Pose, at = 0) {
  o[at] = b.x;
  o[at + 1] = b.y;
  o[at + 2] = b.z;
  o[at + 3] = b.yaw;
  o[at + 4] = b.pitch;
  o[at + 5] = b.roll;
  o[at + 6] = b.cF;
  o[at + 7] = b.cR;
  o[at + 8] = b.steer;
  o[at + 9] = b.wheelF % 62.83185;
  o[at + 10] = b.wheelR % 62.83185;
  o[at + 11] = b.vT;
  o[at + 12] = b.vL;
  o[at + 13] = b.lean;
  o[at + 14] = b.throttle;
  o[at + 15] = b.brake;
  o[at + 16] = b.slide;
  o[at + 17] = TRICKS.indexOf(b.trick);
  o[at + 18] = b.trickHold;
  o[at + 19] = b.air;
  o[at + 20] = b.crashed;
  o[at + 21] = b.gF ? 1 : 0;
  o[at + 22] = b.gR ? 1 : 0;
  o[at + 23] = b.spinUp;
  o[at + 24] = b.rpm;
  o[at + 25] = SURFACES.indexOf(b.surface);
  o[at + 26] = b.vy;
  o[at + 27] = b.boost > 0 ? 1 : b.rail > 0 ? 2 : b.compose > 0 ? 3 : 0;
  // how far through the kick, signed by side
  o[at + 28] = (b.kickT / KICK.TIME) * b.kickSide;
  o[at + 29] = b.flinch;
  o[at + 30] = b.shaken;
  return o;
}

const ANGLES = [3, 4, 5];
const SPINS = [9, 10];
/** Values that are one thing or another, never in between. */
export const STEPS = [17, 21, 22, 25, 27];
export function lerpPose(a: Pose, b: Pose, t: number, out: Pose, ai = 0, bi = 0) {
  // a respawn is a cut, not a slide across the map
  const jump = Math.abs(a[ai] - b[bi]) + Math.abs(a[ai + 2] - b[bi + 2]) > 6;
  if (jump) t = t < 0.5 ? 0 : 1;
  for (let i = 0; i < POSE_N; i++) out[i] = a[ai + i] + (b[bi + i] - a[ai + i]) * t;
  for (const i of ANGLES) out[i] = a[ai + i] + wrapPi(b[bi + i] - a[ai + i]) * t;
  for (const i of SPINS) {
    let d = b[bi + i] - a[ai + i];
    if (d < -31) d += 62.83185;
    else if (d > 31) d -= 62.83185;
    out[i] = a[ai + i] + d * t;
  }
  for (const i of STEPS) out[i] = (t < 0.5 ? a[ai + i] : b[bi + i]);
  return out;
}

/** Fixed-rate recording of a group of bikes. */
export class Recorder {
  private chunks: Float32Array[] = [];
  frames = 0;
  static readonly PER = 256;
  constructor(readonly bikes: number, readonly hz = 30, readonly maxFrames = 30 * 60 * 9) {}
  push(poses: Pose[]) {
    if (this.frames >= this.maxFrames) return;
    const c = Math.floor(this.frames / Recorder.PER), i = this.frames % Recorder.PER;
    if (!this.chunks[c]) this.chunks[c] = new Float32Array(Recorder.PER * this.bikes * POSE_N);
    for (let b = 0; b < this.bikes; b++) this.chunks[c].set(poses[b], (i * this.bikes + b) * POSE_N);
    this.frames++;
  }
  get duration() {
    return Math.max(0, (this.frames - 1) / this.hz);
  }
  sample(bike: number, t: number, out: Pose) {
    const f = Math.max(0, Math.min(this.frames - 1.001, t * this.hz)), i = Math.floor(f), j = Math.min(this.frames - 1, i + 1);
    const at = (n: number) => ({ c: this.chunks[Math.floor(n / Recorder.PER)], o: ((n % Recorder.PER) * this.bikes + bike) * POSE_N });
    const A = at(i), B = at(j);
    return lerpPose(A.c, B.c, f - i, out, A.o, B.o);
  }
}
