import * as T from 'three';
import type { Daylight } from '../race/daylight';
import type { Pack } from '../race/pack';
import type { Session } from '../race/session';
import { capture, lerpPose, POSE as P, POSE_N } from '../sim/pose';
import { smooth } from '../core/math';
import { riderPaint, RiderModel } from './chase';
import { helmetGeometry } from './ghost-rider';
import { RiderMotion } from './rider-motion';
import type { RiderKit } from './rider-v6';

// Allocate each rider on first use. They remain
// children of the course scene so a course change also frees their geometry.
class Competitor {
  readonly model: RiderModel;
  readonly previous = new Float32Array(POSE_N);
  readonly current = new Float32Array(POSE_N);
  readonly pose = new Float32Array(POSE_N);
  fallen = false;
  constructor(
    scene: T.Scene,
    readonly number: number,
    kit?: RiderKit,
  ) {
    this.model = new RiderModel(scene, number, kit);
  }
}

type Projectile = Pack['combat']['projectiles'][number];

// One helmet per thrower. They share the shell geometry and the rider
// shader, including the livery and reflective detailing under headlamps.
class FlyingHelmet {
  readonly mesh;
  readonly uniforms;
  private readonly previous = new T.Vector3();
  private readonly current = new T.Vector3();
  private yaw = 0;
  private age = -1;
  private previousAge = 0;

  constructor(geometry: T.BufferGeometry, color: string, owner: number) {
    const { paint, uniforms } = riderPaint(color, new RiderMotion(owner));
    this.uniforms = uniforms;
    this.mesh = new T.Mesh(geometry, paint);
    this.mesh.name = 'Flying helmet ' + owner;
    this.hide();
  }
  hide() {
    this.mesh.visible = false;
    this.age = -1;
  }
  sample(h: Projectile, yaw: number) {
    if (this.age === h.age) return;
    this.previous.copy(this.current);
    this.previousAge = this.age;
    this.current.set(h.x, h.y, h.z);
    if (this.age < 0 || h.age < this.age) {
      this.yaw = yaw;
      this.previous.copy(this.current);
      this.previousAge = h.age;
    }
    this.age = h.age;
  }
  draw(light: Daylight, alpha: number, crouched: boolean) {
    const t = T.MathUtils.lerp(this.previousAge, this.age, alpha);
    this.mesh.visible = true;
    this.mesh.position.lerpVectors(this.previous, this.current, alpha);
    if (crouched) this.mesh.position.y -= .26 * smooth(.09, 0, t);
    this.mesh.rotation.set(-16 * t, this.yaw + 4.6 * t, 8.2 * t, 'YXZ');
    this.uniforms.night.value = Math.min(1, light.night + 0.32 * light.dusk);
  }
}

export class Competitors {
  private pool = new Map<number, Competitor>();
  private readonly aim = new T.Vector3();
  private readonly helmets = new Map<number, FlyingHelmet>();
  private shell?: T.BufferGeometry;
  private colors = new Map<number, string>();
  private actors: Competitor[] = [];
  pack: Pack | null = null;
  constructor(private scene: T.Scene, private readonly kit?: RiderKit) {}
  setGrid(pack: Pack | null, colors: Map<number, string>) {
    this.pack = pack;
    for (const helmet of this.helmets.values()) helmet.hide();
    this.actors.forEach((a) => a.model.reset());
    this.actors =
      pack?.riders.map(({ number }) => {
        const actor = this.pool.get(number) ?? new Competitor(this.scene, number, this.kit);
        this.pool.set(number, actor);
        return actor;
      }) ?? [];
    this.paint(colors);
    this.tick(true);
  }
  paint(colors: Map<number, string>) {
    this.colors = colors;
    for (const a of this.actors) a.model.setPaint(colors.get(a.number)!);
    for (const [id, helmet] of this.helmets) helmet.uniforms.paintColor.value.set(colors.get(id)!);
  }
  targetScreen(number: number, camera: T.PerspectiveCamera, size: T.Vector2) {
    if (!this.pool.get(number)?.model.headTop(this.aim)) return null;
    const { x, y, z } = this.aim.project(camera);
    if (!(Math.abs(x) <= 1 && Math.abs(y) <= 1 && Math.abs(z) <= 1)) return null;
    return { x: (x + 1) * size.x * 0.5, y: (1 - y) * size.y * 0.5 };
  }
  private flight(h: Projectile) {
    let helmet = this.helmets.get(h.owner);
    if (!helmet) {
      this.shell ??= this.kit?.shell() ?? helmetGeometry();
      helmet = new FlyingHelmet(this.shell, this.colors.get(h.owner)!, h.owner);
      this.helmets.set(h.owner, helmet);
      this.scene.add(helmet.mesh);
    }
    const yaw = h.owner === 1 ? this.pack!.session.bike.yaw : this.pool.get(h.owner)!.current[P.YAW];
    helmet.sample(h, yaw);
    return helmet;
  }
  tick(snap = false) {
    if (!this.pack) return;
    for (const [i, actor] of this.actors.entries()) {
      actor.previous.set(actor.current);
      const { bike, fall } = this.pack.riders[i];
      capture(bike, actor.current);
      if (snap || (actor.fallen && !fall.active)) actor.previous.set(actor.current);
      actor.fallen = fall.active;
    }
    for (const h of this.pack.combat.projectiles) this.flight(h);
  }
  draw(session: Session, light: Daylight, dt: number, alpha: number, calm: boolean, third: boolean, sport = false) {
    if (!this.pack) return;
    for (const helmet of this.helmets.values()) helmet.mesh.visible = false;
    for (const h of this.pack.combat.projectiles) this.flight(h).draw(light, alpha, sport && h.owner === 1);
    let nearest: RiderModel | undefined;
    let nearestDistance = 3.5;
    for (const [i, actor] of this.actors.entries()) {
      const { model, pose } = actor;
      const { bike, distance, finishTime, fall } = this.pack.riders[i];
      // The timing cursor compresses ramps and stops on the loop. A rider
      // below us can be behind in the race but directly in front of us.
      const acrossDecks = session.neon && bike.course !== session.bike.course;
      const ahead = acrossDecks
        ? Math.hypot(bike.x - session.bike.x, bike.y - session.bike.y, bike.z - session.bike.z)
        : session.neon ? bike.proj.s - session.bike.proj.s : distance - session.distance;
      // Preserve the silhouette at bar-to-bar distance. Only protected
      // riders can overlap, and only those should fade through the player.
      const lateral = bike.proj.d - session.bike.proj.d;
      const separation = acrossDecks ? ahead : Math.hypot(lateral * 1.55, ahead);
      const ghosting = Math.max(fall.protection, session.fall.protection);
      const nearFade = ghosting > 0 ? smooth(0.16, 1.25, separation) : 1;
      const rear = fall.active ? -8 : third ? -4.6 : -1.7;
      const visibility =
        (1 - 0.56 * smooth(0, 0.4, fall.protection)) *
        nearFade *
        smooth(rear, rear * 0.56, ahead) *
        (1 - smooth(86, 140, ahead));
      if (finishTime !== null || visibility <= 0) {
        model.hide();
        continue;
      }
      lerpPose(actor.previous, actor.current, alpha, pose);
      model.setLighting(light.dusk, light.night);
      model.setCombat(this.pack.combat, bike.kickT ? pose[P.KICK] : 0, fall.active, dt);
      model.animate(bike, pose, dt, calm, visibility, fall);
      if (
        !acrossDecks && session.fall.active &&
        fall.active &&
        Math.abs(fall.elapsed - session.fall.elapsed) < 0.05 &&
        separation < nearestDistance
      ) {
        nearestDistance = separation;
        nearest = model;
      }
    }
    return nearest?.fallFocus;
  }
}
