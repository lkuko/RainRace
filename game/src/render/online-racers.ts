import type * as T from 'three';
import { clamp, smooth } from '../core/math';
import type { OnlineRoom, OnlineState } from '../net/protocol';
import type { Session } from '../race/session';
import { Bike, STOCK } from '../sim/bike';
import { lerpPose, POSE as P, SURFACES, type Pose } from '../sim/pose';
import type { Daylight } from '../race/daylight';
import { RiderModel } from './chase';
import type { RiderKit } from './rider-v6';

interface RemoteActor {
  readonly id: string;
  readonly model: RiderModel;
  readonly bike: Bike;
  readonly previous: Pose;
  readonly current: Pose;
  readonly pose: Pose;
  state: OnlineState | null;
  previousAt: number;
  currentAt: number;
}

/** Interpolates relayed human snapshots without feeding latency into local physics. */
export class OnlineRacers {
  private readonly actors = new Map<string, RemoteActor>();
  private readonly pool = new Map<number, RiderModel>();

  constructor(private readonly scene: T.Scene, private readonly kit?: RiderKit) {}

  setRoster(room: OnlineRoom | null, self: string, session: Session, colors: Map<number, string>) {
    const wanted = new Set(room?.players.filter(player => player.id !== self).map(player => player.id));
    for (const [id, actor] of this.actors) {
      if (!wanted.has(id)) {
        actor.model.hide();
        this.actors.delete(id);
      }
    }
    for (const player of room?.players ?? []) {
      if (player.id === self || this.actors.has(player.id)) continue;
      const model = this.pool.get(player.number) ?? new RiderModel(this.scene, player.number, this.kit);
      this.pool.set(player.number, model);
      model.setPaint(colors.get(player.number) ?? colors.get(1)!);
      const bike = new Bike({ ...STOCK }, session.course, session.terrain);
      this.actors.set(player.id, {
        id: player.id,
        model,
        bike,
        previous: new Float32Array(31),
        current: new Float32Array(31),
        pose: new Float32Array(31),
        state: null,
        previousAt: 0,
        currentAt: 0,
      });
    }
  }

  push(id: string, state: OnlineState, at = performance.now()) {
    const actor = this.actors.get(id);
    if (!actor) return;
    // A rider chooses before the start. Never rebuild meshes in response
    // to repeated or alternating choices on subsequent snapshots.
    if (!actor.state) actor.model.setMotorcycle(state.motorcycle === 'v6' ? 'v6' : 'classic');
    actor.previous.set(actor.current);
    actor.current.set(state.pose);
    if (!actor.state || state.seq < actor.state.seq) actor.previous.set(actor.current);
    actor.previousAt = actor.state && state.seq >= actor.state.seq ? actor.currentAt || at : at;
    actor.currentAt = at;
    actor.state = state;
    actor.bike.surface = SURFACES[Math.round(actor.current[P.SURF])] ?? 'PACKED';
    actor.bike.spinUp = actor.current[P.SPIN];
    actor.bike.drift = clamp(actor.current[P.SLIDE], 0, 1);
    actor.bike.drive = actor.current[P.BOOST] ? 1.35 : 1;
  }

  hide() {
    for (const actor of this.actors.values()) actor.model.hide();
  }

  draw(session: Session, light: Daylight, dt: number, calm: boolean, third: boolean, at = performance.now()) {
    for (const actor of this.actors.values()) {
      const state = actor.state;
      if (!state || state.fall || state.finished) {
        actor.model.hide();
        continue;
      }
      let course = session.course;
      if (session.neon && state.path in session.neon.roads) course = session.neon.roads[state.path as keyof typeof session.neon.roads];
      else if (session.quarry && state.path === 'cut') course = session.quarry.cut;
      const changed = actor.bike.course !== course;
      actor.bike.course = course;
      const x = state.pose[P.X], z = state.pose[P.Z];
      // A first snapshot can arrive halfway across the moving street span.
      const hint = course.def.bascule ? Math.round(course.startS + state.distance) : changed ? -1 : actor.bike.proj.i;
      course.project(x, z, hint, actor.bike.proj, 5);
      const span = actor.currentAt - actor.previousAt;
      const alpha = span > 0 ? clamp((at - actor.previousAt) / span, 0, 1) : 1;
      lerpPose(actor.previous, actor.current, alpha, actor.pose);
      const acrossDecks = session.neon && course !== session.bike.course;
      const ahead = acrossDecks
        ? Math.hypot(actor.pose[P.X] - session.bike.x, actor.pose[P.Y] - session.bike.y, actor.pose[P.Z] - session.bike.z)
        : state.distance - session.distance;
      const rear = third ? -4.6 : -1.7;
      const visibility = smooth(rear, rear * 0.56, ahead) * (1 - smooth(86, 140, ahead));
      if (visibility <= 0) {
        actor.model.hide();
        continue;
      }
      actor.model.setLighting(light.dusk, light.night);
      actor.model.setCombat(undefined, 0, false, dt);
      // Remote actors have no branch terrain. Match the locally drawn deck,
      // including when the viewer is on the lower road.
      const lift = course.def.bascule ? session.neon?.bridge.lift : 0;
      actor.model.animate(actor.bike, actor.pose, dt, calm, visibility, undefined, lift);
    }
  }
}
