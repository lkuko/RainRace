import * as T from 'three';
import type { Session } from '../race/session';
import { GhostRider } from './ghost-rider';
import { Competitors } from './competitors';
import { OnlineRacers } from './online-racers';
import { Chase } from './chase';
import type { RiderKit } from './rider-v6';
import type { Motorcycle } from '../data/motorcycle';
import { inkBurst } from './ink-burst';
import { tideLevel, tideDepth, tideReach } from '../world/coast';
import { roadMesh } from './ground';
import { markers } from './signs';
import { addQuarrySigns } from './quarry-signs';
import { QUARRY } from '../world/quarry';
import { addLowBars } from './low-bars';
import { addForkBridge } from './fork-bridge';
import { addRockfalls } from './rockfall';
import { atmosphere } from './weather';

export type SceneryBuilder = typeof import('./scenery').addScenery | typeof import('./neon').addNeon;

// One active course at a time. The cockpit, renderer, mirror and noise texture
// belong to the stage and survive a course change.
export class RaceWorld {
  readonly scene = new T.Scene();
  readonly ghost: GhostRider;
  readonly competitors: Competitors;
  readonly online: OnlineRacers;
  readonly chase: Chase;
  readonly ink = inkBurst(this.scene);
  readonly weather: ReturnType<typeof atmosphere>;
  readonly road: ReturnType<typeof roadMesh>;
  readonly scenery: (t: number) => void;
  readonly setFinish: (m: number) => void;
  readonly land: boolean;
  constructor(
    readonly session: Session,
    private noise: T.Texture,
    private mirror: T.Texture,
    addScenery: SceneryBuilder,
    kit?: RiderKit,
    motorcycle?: Motorcycle,
  ) {
    this.chase = new Chase(this.scene, 1, kit, motorcycle);
    this.ghost = new GhostRider(this.scene, kit ? this.chase.skin : undefined);
    this.competitors = new Competitors(this.scene, kit);
    this.online = new OnlineRacers(this.scene, kit);
    const { course, terrain } = session;
    this.land = course.def.id !== 'COAST';
    // The viaduct has its own decks, signals and gates. The ordinary terrain
    // mesh (with a solid bank on both sides) would fill its underpasses.
    if ('neon' in addScenery) {
      const city = addScenery(this.scene, session, noise, mirror);
      this.weather = atmosphere(this.scene, noise, course.def.id, city.rainExposure);
      this.road = city.road;
      this.scenery = city.update;
      this.setFinish = city.setFinish;
      return;
    }
    this.weather = atmosphere(this.scene, noise, course.def.id);
    this.road = roadMesh(course, noise, mirror);
    this.scene.add(this.road);
    const trail = session.quarry && roadMesh(session.quarry.cut, noise, mirror);
    if (trail) {
      // Both surfaces see the same light, weather and reflection pass, but
      // have their own local pool coordinates and bridge positions.
      const { wetMap, wetLength, bridge } = trail.material.uniforms;
      Object.assign(trail.material.uniforms, this.road.material.uniforms, { wetMap, wetLength, bridge });
      trail.name = 'Quarry shortcut';
      this.road.add(trail);
      addQuarrySigns(this.scene, course);
    }
    const scenery = addScenery(this.scene, course, terrain, this.road.geometry, this.weather.sea);
    const rockfalls = addRockfalls(this.scene, course, session.rockfalls);
    this.scenery = t => {
      const elapsed = session.bike.environmentTime;
      if (trail) trail.visible = session.distance < QUARRY.merge + 180;
      scenery(t, elapsed);
      if (!this.land) {
        const level = tideLevel(elapsed);
        this.road.material.uniforms.tide.value.set(tideReach(level), tideDepth(level));
      }
      rockfalls();
    };
    addForkBridge(this.scene, course);
    addLowBars(this.scene, course);
    this.setFinish = markers(this.scene, course, session.quarry?.cut);
  }

  dispose() {
    const materials = new Set<T.Material>();
    const geometry = new Set<T.BufferGeometry>();
    const textures = new Set<T.Texture>();
    this.scene.traverse((obj) => {
      if (obj instanceof T.InstancedMesh) obj.dispose();
      if (obj instanceof T.Mesh || obj instanceof T.Line || obj instanceof T.Points) geometry.add(obj.geometry);
      if (obj instanceof T.Mesh || obj instanceof T.Line || obj instanceof T.Points || obj instanceof T.Sprite) {
        for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) materials.add(m);
      }
    });
    for (const m of materials) {
      for (const value of Object.values(m)) if (value instanceof T.Texture) textures.add(value);
      if (m instanceof T.ShaderMaterial)
        for (const { value } of Object.values(m.uniforms)) if (value instanceof T.Texture) textures.add(value);
      m.dispose();
    }
    geometry.forEach((g) => g.dispose());
    textures.delete(this.noise);
    textures.delete(this.mirror);
    textures.forEach((t) => t.dispose());
    this.scene.clear();
  }
}
