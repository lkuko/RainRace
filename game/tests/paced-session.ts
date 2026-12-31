import { clamp, damp, smooth } from '../src/core/math';
import { Session, STEP } from '../src/race/session';
import type { Controls } from '../src/sim/bike';
import { coastWidth, COAST_PATH } from '../src/world/coast';
import { PINE } from '../src/world/pine';

/** Reference driver for route, timing and rendering fixtures. Direction
 * requests specify a lane. Player input tests must use Session directly. */
export class PacedSession extends Session {
  private lane = 0;

  protected override drive(u: Controls, direction: number, boost: boolean) {
    if (!this.assist) return super.drive(u, direction, boost);
    if (this.neon) return this.neon.control(u, direction, 'driver', boost);
    const { bike: b, branch, quarry } = this;
    if (this.time === STEP || (this.fall.protected && !b.speed)) this.lane = 0;
    const s = b.proj.s, m = s - b.course.startS;
    const extra = this.coast ? coastWidth(m) - 5 : 0;
    const reach = 3.5 + extra + 4 * smooth(.15, 7, Math.abs(this.turnDuration));
    const technical = this.pine?.taking, shortcut = this.coast?.taking, trail = quarry?.leaving;
    const request = trail ? direction * (quarry?.taking && m > 15 ? reach * .56 : 0)
      : shortcut ? direction * (m < COAST_PATH.entry + 12 ? 0 : reach * .55)
      : technical ? direction * (m < PINE.entry + 12 ? 0 : reach * .52)
      : branch ? direction * (s < this.course.fork.start + 12 ? 0 : reach * .42) : direction * reach;
    this.lane = damp(this.lane, request, direction ? 7 : branch || technical || shortcut || trail ? 2.4 : .45, STEP);
    u.steer = clamp(this.lineSteer(this.lane, direction) + (u.rearBrake ? direction * .24 : 0), -1, 1);
    this.styleBoost.control(boost);
    quarry?.limit(u);
    if (technical && this.distance > PINE.turnIn - 38 && this.distance < PINE.turnOut - 9 && u.throttle) {
      u.throttle *= smooth(19.5, 18.5, b.vT);
      u.brake = Math.max(u.brake, .45 * smooth(19.5, 23, b.vT));
    }
  }
}
