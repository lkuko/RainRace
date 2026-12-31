import { clamp, rng } from '../core/math';
import type { TrackId } from '../data/tracks';
import { SCENERY_INSET, WHEELBASE, type Bike } from '../sim/bike';
import { ridingPose } from '../sim/pose';
import type { Course } from './course';
import { QUARRY, quarryCut } from './quarry-route';

// Metres from the start and the bank the rocks fall from. The seaward
// shoulder and the stream beside the pine road have no cliff above them.
const banks: Record<TrackId, [number, number][]> = {
  NEON: [],
  COAST: [[508, 1], [890, 1]],
  PINE: [[550, -1], [1160, -1]],
  QUARRY: [[QUARRY.fall, 1]],
};

const G = 9.81, BOUNCE = 0.36;
// A shared simulation clock keeps both quarry chutes predictable even if
// the rider stops, remounts, or takes a different line from the pack.
const PERIOD = 10, RELEASE = 5.7;

interface Stone {
  age: number;
  delay: number;
  radius: number;
  dropTime: number;
  stopTime: number;
  endS: number;
  endD: number;
  drift: number;
  travel: number;
  s: number;
  d: number;
  x: number;
  y: number;
  z: number;
  spin: number;
}

/** Shared world positions for the riders, the rocks and their shadows.
 * Coastal and forest slides are triggered once by the first bike. */
export class Rockfalls {
  readonly zones: { course: Course; s: number; side: number; started: boolean; stones: Stone[] }[];
  private phase = 0;

  constructor(private readonly course: Course) {
    this.zones = banks[course.def.id].map(([m, side]) => ({
      course, s: course.startS + m, side, started: false, stones: [],
    }));
    if (course.def.id === 'QUARRY') {
      const cut = quarryCut(course);
      this.zones.push({ course: cut, s: cut.startS + QUARRY.cutFall, side: -1, started: false, stones: [] });
    }
    this.reset();
  }

  reset(seed = Math.random() * 0x100000000) {
    this.phase = 0;
    const r = rng(seed);
    for (const zone of this.zones) {
      const quarry = zone.course.def.id === 'QUARRY', cut = zone.course.def.quarryCut;
      zone.started = false;
      zone.stones = [-7, 0, 7].map((offset, i) => {
        const radius = r.range(0.62, 0.94);
        const dropTime = r.range(0.98, 1.17);
        const delay = quarry ? RELEASE + i * r.range(.61, .78) : r.range(.08, .39) + i * r.range(.76, 1.03);
        const endS = zone.s + offset + r.range(-1.5, 1.5);
        // Main-road debris only occupies the exposed shoulder. On the
        // shortcut it rolls through the riding line and off the far bank.
        const bank = zone.course.hw + 1.6;
        const endD = zone.side * (cut ? -bank : radius + (quarry ? r.range(2.35, 2.75) : r.range(3.1, 3.56)));
        return {
          age: -delay, delay,
          radius, dropTime, stopTime: dropTime * (1 + 2 * BOUNCE + 2 * BOUNCE ** 2),
          endS, endD, drift: r.range(-1.35, 1.35),
          travel: zone.side * (cut ? 2 * bank : r.range(5.5, 7.2)),
          s: 0, d: 0, x: 0, y: 0, z: 0, spin: 0,
        };
      });
    }
  }

  cue(s: number, course = this.course, finish = Infinity) {
    for (const zone of this.zones) {
      if (zone.course !== course || zone.s > finish) continue;
      const gap = zone.s - s;
      const quarry = course.def.id === 'QUARRY';
      if (gap > (quarry ? 88 : 66) || gap < -11) continue;
      const distance = gap > 10 ? ' ' + Math.ceil(gap - 10) + ' m' : '';
      const warning = (zone.side > 0 ? '右侧落石' : '左侧落石') + distance + '  ·  ';
      if (!quarry) return warning + (zone.side > 0 ? '靠左避让' : '靠右避让');
      const left = (zone.started ? PERIOD : RELEASE) - this.phase;
      const seconds = (Math.ceil(left * 10) / 10).toFixed(1) + ' 秒';
      // Once inside the chute, stopping would leave the rider in the path
      // of the next stone. Keep the countdown for riders on the approach.
      if (course.def.quarryCut && gap <= 10) return warning + '尽快驶离';
      if (!zone.started) return warning + seconds + '后落下';
      return warning + (course.def.quarryCut ? '等候 ' : '靠左 ') + seconds;
    }
    return null;
  }

  step(dt: number, leadS: number) {
    const quarry = this.course.def.id === 'QUARRY';
    if (quarry) this.phase = (this.phase + dt) % PERIOD;
    for (const zone of this.zones) {
      if (!quarry && !zone.started && (leadS < zone.s - 59 || leadS > zone.s + 11)) continue;
      zone.started = !quarry || this.phase >= RELEASE;
      const course = zone.course;
      for (const rock of zone.stones) {
        const t = Math.min(rock.stopTime, quarry ? this.phase - rock.delay : rock.age + dt);
        if (rock.age === t) continue;
        rock.age = t;
        if (t < 0) continue;
        // The shortcut slopes across the road so its rocks keep rolling.
        const remaining = rockTravel(course, t / rock.stopTime);
        rock.s = rock.endS + rock.drift * remaining;
        rock.d = rock.endD + rock.travel * remaining;
        rock.spin = rock.travel * (1 - remaining) / rock.radius;
        course.pointAt(rock.s, rock.d, rock);
        const fall = rock.dropTime, bounce = fall * BOUNCE;
        const elapsed = t - fall;
        const second = elapsed - 2 * bounce;
        const lift = elapsed < 0 ? fall * fall - t * t :
          second < 0 ? elapsed * (2 * bounce - elapsed) : second * (2 * bounce * BOUNCE - second);
        rock.y = course.surface(rock.s, rock.d) + rock.radius + 0.5 * G * lift;
      }
    }
  }

  hits(b: Bike) {
    for (const zone of this.zones) {
      if (!zone.started || zone.course !== b.course || Math.abs(zone.s - b.proj.s) > 13) continue;
      for (const rock of zone.stones) {
        if (rock.age < 0 || Math.abs(rock.s - b.proj.s) > 3) continue;
        // Closest point on the bike centreline to the moving stone.
        const dx = rock.x - b.x, dz = rock.z - b.z;
        const hx = -Math.sin(b.yaw), hz = -Math.cos(b.yaw);
        const along = clamp(dx * hx + dz * hz, -WHEELBASE / 2, WHEELBASE / 2);
        const r = rock.radius + 0.45 - SCENERY_INSET;
        if ((dx - along * hx) ** 2 + (dz - along * hz) ** 2 > r * r) continue;
        const pose = ridingPose(b.course, b.proj.s, b.proj.d, b.yaw, b.y, b.pitch, b.gF, b.gR);
        const bottom = pose.ground + pose.lift;
        const top = bottom + 0.4 + 1.4 * Math.cos(b.roll);
        if (rock.y + rock.radius >= bottom && rock.y - rock.radius <= top) return true;
      }
    }
    return false;
  }
}

export function rockTravel(course: Course, fraction: number) {
  return course.def.quarryCut ? 1 - fraction : (1 - fraction) ** 2;
}
