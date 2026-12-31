import * as T from 'three';
import { damp, sat, smooth } from '../core/math';
import type { Combat } from '../race/combat';
import { STEP } from '../race/fall';
import { KICK, WHEELBASE } from '../sim/bike';
import { POSE as P, type Pose } from '../sim/pose';

// Authored radii scaled with the 1.46 m wheelbase in export-rider.py.
export const V6_FRONT = .30166667 * WHEELBASE / 1.46;
export const V6_REAR = .315 * WHEELBASE / 1.46;

// Sample longitudinal load on physics ticks. The camera and the bars share
// the envelope even when several ticks run between two rendered frames.
export class RideLoad {
  drive = 0;
  dive = 0;
  reset() {
    this.drive = this.dive = 0;
  }
  tick(prev: Pose, now: Pose) {
    const acceleration = (now[P.VT] - prev[P.VT]) / STEP;
    const rolling = smooth(.3, 3, now[P.VT]);
    const pulling = now[P.GR] && prev[P.GR] && now[P.THR] > 0 && !now[P.BRK];
    const load = pulling ? rolling * smooth(.55, 6.5, acceleration) : 0;
    this.drive = damp(this.drive, load, load > this.drive ? 10 : 15, STEP);
    const braking = now[P.GF] ? now[P.BRK] * (.4 + .6 * smooth(0, 8, -acceleration)) : 0;
    this.dive = damp(this.dive, rolling * (braking + .24 * now[P.SLIDE]), 9, STEP);
  }
  apply(camera: T.PerspectiveCamera, time: number, chase: boolean, rpm: number) {
    const power = this.drive * (chase ? .52 : 1);
    const buzz = .68 * Math.sin(67 * time) + .32 * Math.sin(83 * time + .7);
    // The head lags the bike a few centimetres under power. A trailing
    // camera follows only a small part of this movement.
    camera.translateZ(.055 * power);
    camera.rotation.x += power * (.009 + (.0016 + .0011 * rpm) * buzz);
    camera.rotation.z += power * .0014 * Math.sin(47 * time);
  }
}

// Rotate a rigid segment around its proximal joint, moving the joint with
// the parent segment. In particular the boot sole can turn independently
// of the shin without either segment having to stretch.
const pivot = new T.Vector3(),
  destination = new T.Vector3(),
  angles = new T.Euler();
function joint(
  out: T.Matrix4,
  parent: T.Matrix4 | null,
  x: number,
  y: number,
  z: number,
  pitch: number,
  yaw: number,
  roll: number,
) {
  pivot.set(x, y, z);
  destination.copy(pivot);
  if (parent) destination.applyMatrix4(parent);
  out.makeRotationFromEuler(angles.set(pitch, yaw, roll, 'YZX'));
  out.setPosition(destination.sub(pivot.applyMatrix4(out)));
}

export class RiderMotion {
  // A kick or throw needs only one side. In a fall both sides articulate
  // independently, in thigh / shin / boot / upper arm / forearm order.
  readonly joints = Array.from({ length: 10 }, () => new T.Matrix4());
  // Signed kick lift, hand lift, and forward reach are also used by the
  // first-person camera and gloves, where the rider mesh is hidden.
  readonly action = new T.Vector3();
  helmet = true;
  sport = false;
  constructor(private readonly number: number) {}

  applyWind(camera: T.PerspectiveCamera, time: number, speed: number, chase: boolean, calm: boolean, gust = 0) {
    if (!this.helmet) windBuffet(camera, time, speed, chase, (calm ? .2 : 1) * (1 + .22 * sat(gust)));
  }

  update(combat: Combat | undefined, kick: number, fallen: boolean, dt = 0) {
    const previousLift = this.action.y;
    this.helmet = combat?.hasHelmet(this.number) ?? true;
    this.action.set(0, 0, 0);
    if (fallen) return;
    if (kick) {
      const side = Math.sign(kick);
      const t = Math.abs(kick) * KICK.TIME;
      const raise = smooth(0, KICK.HIT * 0.78, t) * smooth(KICK.TIME, KICK.LATE + 0.03, t);
      const push = smooth(0.066, KICK.HIT, t) * smooth(KICK.TIME - 0.075, KICK.LATE, t);
      const swing = side * (0.69 * raise + 0.68 * push);
      const [thigh, shin, boot] = this.joints;
      const s = this.sport;
      joint(thigh, null, side * .111, s ? .92 : 1.009, s ? .31 : .107, -.7 * push, 0, swing);
      joint(shin, thigh, side * (s ? .246 : .193), s ? .725 : .772, s ? .064 : -.181, .83 * push - .21 * raise, 0, swing);
      joint(boot, shin, side * (s ? .25 : .205), .44, s ? .272 : .091, 0, 0, swing);
      this.action.x = side * raise;
    }
    if (!combat) return;
    const ready = this.number === 1 ? combat.lockProgress : combat.threat === this.number ? combat.danger : 0;
    const age = this.helmet ? 0 : (combat.projectiles.find((h) => h.owner === this.number)?.age ?? 1);
    // Smooth discrete taps while reaching up, but time the follow-through
    // to the simulation once the projectile leaves the hand.
    const lift = this.helmet
      ? damp(previousLift, smooth(0.56, 0.91, ready), 22, dt)
      : smooth(0.3, 0.085, age);
    if (lift < 0.001) return;
    const reach = smooth(0, 0.065, age) * lift;
    this.action.y = lift;
    this.action.z = reach;
    const arm = this.joints[3],
      forearm = this.joints[4];
    if (this.sport) {
      joint(arm, null, .19, 1.212, .019, 0, .28 * lift + .5 * reach, 1.08 * lift);
      joint(forearm, arm, .275, 1.016, -.06, 1.03 * lift - .39 * reach, .65 * (lift - reach), 0);
    } else {
      joint(arm, null, .184, 1.365, -.062, 0, .28 * lift + .5 * reach, 1.08 * lift);
      joint(forearm, arm, .339, 1.24, .032, 1.03 * lift - .39 * reach, .65 * (lift - reach), 0);
    }
  }
}

// Applied to the fully framed camera once per draw. The wind depends on
// race time and speed, so a pause or a slow frame cannot accumulate drift.
export function windBuffet(camera: T.PerspectiveCamera, time: number, speed: number, chase: boolean, scale = 1) {
  // Throws often happen on the starting straight. Make the wind noticeable
  // while accelerating, then build to a bounded gust at racing speed.
  const pressure = 0.4 * smooth(0, 8, speed) + 0.6 * smooth(0, 25, speed);
  const gust = scale * pressure * (chase ? 1.23 : 1.4) * (0.76 + 0.24 * Math.sin(5.4 * time));
  camera.rotation.x += gust * (0.009 * Math.sin(time * 24) + 0.004 * Math.sin(time * 41));
  camera.rotation.y += gust * 0.008 * Math.sin(time * 17.5 + 1);
  camera.rotation.z += gust * (0.013 * Math.sin(time * 13) + 0.005 * Math.sin(time * 31));
}
