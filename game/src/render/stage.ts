import * as T from 'three';
import type { Session } from '../race/session';
import { capture, lerpPose, POSE_N, POSE as P, ridingPose } from '../sim/pose';
import { CameraRig } from './camera';
import { RideLoad } from './rider-motion';
import { Cockpit } from './cockpit';
import type { Motorcycle } from '../data/motorcycle';
import type { RiderKit } from './rider-v6';
import { noiseMap } from './ground';
import { RaceWorld, type SceneryBuilder } from './race-world';
import { PAINTS } from '../data/paint';
import { gridColors } from '../race/grid';
import type { Pack } from '../race/pack';
import type { OnlineRoom, OnlineState } from '../net/protocol';
import { daylight, type TimeMode } from '../race/daylight';
import { applyLighting } from './lighting';
import type { Climate } from '../race/climate';
import type { GhostPose } from '../race/ghost';
import { clamp, damp, smooth, wrapPi } from '../core/math';
import { sampleRouteEffects } from '../race/route-effects';

export class Stage {
  private readonly noise = noiseMap();
  private world: RaceWorld;
  thirdPerson = false;
  timeMode: TimeMode = 'day';
  colors = gridColors(PAINTS[0].color);
  private readonly camera = new T.PerspectiveCamera(60, 1, 0.12, 850);
  private readonly rig = new CameraRig(this.camera);
  private readonly reflection = this.camera.clone();
  private readonly target = new T.WebGLRenderTarget(512, 288);
  private readonly renderer: T.WebGLRenderer;
  private readonly bars = new Cockpit();
  private readonly ghostPos = new T.Vector3();
  private look = 0;
  private readonly load = new RideLoad();
  limitedVision = false;
  private bump = 0;
  private roadPulse = 0;
  private roadSide = 0;
  rival: GhostPose | null = null;
  private readonly head = new T.Vector3();
  private readonly viewport = new T.Vector2();
  private readonly prev = new Float32Array(POSE_N);
  private readonly pose = new Float32Array(POSE_N);
  private readonly now = new Float32Array(POSE_N);
  private frame = 0;
  private scale = 1;
  private lastScaleTime = 0;
  private lastScaleFrame = 0;
  private staticTime = -1;
  private menu = true;
  private autoScale = true;
  calm = false;
  private readonly motion = matchMedia('(prefers-reduced-motion: reduce)');
  get steadyRemount() {
    return this.calm || this.motion.matches;
  }

  constructor(session: Session, canvas: HTMLCanvasElement, scenery: SceneryBuilder,
    private readonly kit?: RiderKit, private motorcycle: Motorcycle = 'classic') {
    this.renderer = new T.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.autoClear = false;
    this.rig.mode = 'HELMET';
    if (!kit) this.motorcycle = 'classic';
    this.bars.setMotorcycle(this.motorcycle);
    this.world = new RaceWorld(session, this.noise, this.target.texture, scenery, kit, this.motorcycle);
    this.reset();
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }
  changeCourse(session: Session, scenery: SceneryBuilder) {
    const previous = this.world;
    this.world = new RaceWorld(session, this.noise, this.target.texture, scenery, this.kit, this.motorcycle);
    previous.dispose();
    this.world.chase.setPaint(this.colors.get(1)!);
    this.rival = null;
    this.reset();
    this.renderer.getDrawingBufferSize(this.world.road.material.uniforms.screen.value);
  }
  setGrid(pack: Pack | null) {
    this.world.competitors.setGrid(pack, this.colors);
    this.staticTime = -1;
  }
  setOnline(room: OnlineRoom | null, self = '') {
    this.world.online.setRoster(room, self, this.world.session, this.colors);
    this.staticTime = -1;
  }
  onlineState(id: string, state: OnlineState) {
    this.world.online.push(id, state);
  }
  // Call after draw so the target follows the interpolated helmet even on
  // banked roads. Renderer size is in CSS pixels regardless of render scale.
  targetScreen(number: number): { x: number; y: number } | null {
    return this.world.competitors.targetScreen(number, this.camera, this.renderer.getSize(this.viewport));
  }
  setPaint(id: string) {
    const { color } = PAINTS.find((p) => p.id === id) ?? PAINTS[0];
    this.colors = gridColors(color);
    this.world.competitors.paint(this.colors);
    this.world.chase.setPaint(color);
    this.bars.setPaint(color);
    this.staticTime = -1;
  }
  setMotorcycle(value: Motorcycle) {
    if (!this.kit || value === this.motorcycle) return;
    this.motorcycle = value;
    this.world.chase.setMotorcycle(value);
    this.world.ghost.setSkin(this.world.chase.skin);
    this.bars.setMotorcycle(value);
    this.staticTime = -1;
  }
  reset() {
    this.world.setFinish(this.world.session.endM);
    capture(this.world.session.bike, this.now);
    this.prev.set(this.now);
    this.rig.reset();
    this.world.chase.reset();
    this.load.reset();
    this.limitedVision = false;
    this.look = this.bump = this.roadPulse = this.roadSide = 0;
    this.world.ghost.hide();
    this.world.online.hide();
    this.staticTime = -1;
  }
  tick() {
    const { bike, impact, fall } = this.world.session;
    if (impact) this.bump = impact;
    this.world.competitors.tick();
    this.prev.set(this.now);
    capture(bike, this.now);
    if (fall.active) return this.load.reset();
    this.load.tick(this.prev, this.now);
    const compression = Math.max(this.now[P.CF] - this.prev[P.CF], this.now[P.CR] - this.prev[P.CR]);
    // At 120 Hz a 1 cm step is already a 1.2 m/s fork compression.
    const jolt = smooth(0.003, 0.018, compression) * 0.8;
    if (jolt > this.roadPulse) {
      this.roadPulse = jolt;
      this.roadSide = Math.sign(bike.vL || bike.roll);
    }
    if (bike.surface === 'SCREE' && bike.grounded) {
      this.roadPulse = Math.max(this.roadPulse, smooth(4, 19, bike.speed) * 0.42);
    }
    for (const event of bike.events) {
      if (event.type === 'land') {
        this.roadPulse = Math.max(this.roadPulse, clamp(event.impact / 14, 0.26, 0.9));
        this.roadSide = Math.sign(bike.roll);
      } else if (event.type === 'bump') {
        this.roadPulse = Math.max(this.roadPulse, clamp(event.speed / 15, 0.15, 0.9));
        this.roadSide = event.side;
      }
    }
    if (impact) {
      this.roadPulse = Math.max(this.roadPulse, 0.24 + 0.65 * Math.abs(impact));
      this.roadSide = Math.sign(impact);
    }
  }

  private showRival() {
    const rival = this.rival;
    if (!rival || this.menu) return this.world.ghost.hide();
    if (rival.world) {
      // Timing metres alone are ambiguous on different levels of the junction.
      const { x, y, z, pitch } = rival.world;
      const bike = this.world.session.bike;
      const gap = Math.hypot(x - bike.x, y - bike.y, z - bike.z);
      const fade = smooth(1.8, 5, gap) * (1 - smooth(70, 125, gap));
      if (!fade) return this.world.ghost.hide();
      this.world.ghost.show(x, y + .006, z, rival.yaw, rival.roll, pitch, fade);
      return;
    }
    const lead = rival.distance - this.world.session.distance;
    const opacity = smooth(1.8, 5, lead) * (1 - smooth(70, 125, lead));
    if (opacity <= 0) return this.world.ghost.hide();
    const c = this.world.session.course,
      s = c.startS + rival.distance,
      d = rival.lateral;
    const { x, z } = c.pointAt(s, d, this.ghostPos);
    const { ground, groundPitch } = ridingPose(c, s, d, rival.yaw);
    this.world.ghost.show(x, ground + rival.lift + 0.006, z, rival.yaw, rival.roll, groundPitch + rival.pitchOffset, opacity);
  }
  setQuality(level: string) {
    this.autoScale = level === 'auto';
    this.scale = level === 'low' ? 0.65 : 1;
    this.lastScaleTime = 0;
    this.lastScaleFrame = this.frame;
    this.resize();
  }
  private resize() {
    const w = innerWidth,
      h = innerHeight;
    this.camera.aspect = w / h;
    const ratio = Math.min(devicePixelRatio, 1.6, 1920 / w, 1200 / h) * this.scale;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.renderer.getDrawingBufferSize(this.world.road.material.uniforms.screen.value);
    this.target.setSize(
      Math.min(640, Math.round(w * 0.48 * this.scale)),
      Math.min(360, Math.round(h * 0.48 * this.scale)),
    );
    this.staticTime = -1;
  }
  draw(time: number, dt: number, alpha: number, menu: boolean, paused: boolean, conditions: Climate) {
    const { camera, renderer, pose, reflection } = this;
    const { scene, session, land, chase, weather, road } = this.world;
    const { bike } = session;
    const { course, terrain } = bike;
    if (time - this.lastScaleTime > 2) {
      const fps = (this.frame - this.lastScaleFrame) / (time - this.lastScaleTime);
      if (
        this.autoScale &&
        fps < 38 &&
        (this.scale > 0.62 || (fps < 14 && this.scale > 0.58)) &&
        !paused &&
        this.lastScaleTime > 0
      ) {
        this.scale = fps < 14 ? 0.58 : Math.max(0.62, this.scale * 0.83);
        this.resize();
      }
      this.lastScaleFrame = this.frame;
      this.lastScaleTime = time;
    }
    if (menu !== this.menu) {
      this.menu = menu;
      this.reset();
    }
    lerpPose(this.prev, this.now, alpha, pose);
    const third = this.thirdPerson || session.fall.active;
    const steady = this.steadyRemount;
    const v = session.fall.active
      ? session.fall.speed * Math.exp(-5.2 * session.fall.elapsed)
      : Math.max(0, pose[P.VT]);
    const light = daylight(this.timeMode, session.distance);
    const local = course.def.quarryCut ? bike.proj.s - course.startS : session.distance;
    const routeEffects = sampleRouteEffects(course.def.id, local, bike.environmentTime);
    this.bars.setLighting(light.dusk, light.night);
    chase.setLighting(light.dusk, light.night);
    const rider = chase.setCombat(
      this.world.competitors.pack?.combat,
      bike.kickT ? pose[P.KICK] : 0,
      session.fall.active,
      paused ? 0 : dt,
    );
    const { helmet, action } = rider;
    const pairedFall = this.world.competitors.draw(session, light, dt, alpha, this.calm, third, rider.sport);
    this.world.online.draw(session, light, dt, this.calm, third);
    const grid = menu && !!this.world.competitors.pack?.riders.length;
    const compact = grid ? (1 - smooth(440, 590, innerHeight)) * smooth(1.5, 1.95, camera.aspect) : 0;
    const portrait = grid ? 1 - smooth(0.64, 1, camera.aspect) : 0;
    if (!third) chase.hide();
    if (third) {
      chase.follow(camera, pose, session, dt, steady, pairedFall);
      if (menu) {
        // Leave the controls on the left and bring the rider below the
        // practice buttons on a portrait display. The race framing is unchanged.
        const narrow = 1 - smooth(0.6, 1.12, camera.aspect);
        const pan = Math.min(0.32, camera.aspect * (0.2 + narrow * 0.19));
        camera.rotation.y +=
          pan * (1 - portrait) + 0.095 * compact + Math.sin(time * 0.18) * (0.012 - 0.007 * narrow);
        camera.rotation.x += -0.068 + 0.167 * narrow + 0.041 * portrait;
        if (portrait) {
          camera.translateZ(2.8 * portrait);
          camera.position.y += 0.8 * portrait;
        }
        if (narrow > 0) {
          camera.fov += 11 * narrow;
          camera.updateProjectionMatrix();
        }
      }
    } else if (menu) {
      // Frame the staggered grid clear of the menu even on a narrow screen.
      const narrow = 1 - smooth(0.65, 1.6, camera.aspect);
      const at = course.startS + session.startM + (grid ? -4 - 3 * narrow - 0.7 * portrait : 0.4);
      course.pointAt(at, grid ? 0.17 : 0.65, camera.position);
      camera.position.y = course.surface(at, 0) + (grid ? 1.85 + narrow * 0.8 : 1.6);
      const pan = grid ? Math.min(0.29, camera.aspect * 0.205) : Math.min(0.24, camera.aspect * 0.195);
      camera.rotation.set(
        grid ? -0.068 + 0.07 * narrow + 0.135 * portrait : -0.095,
        course.yawAt(at) + pan * (1 - portrait) + 0.13 * compact + Math.sin(time * 0.18) * 0.012,
        0,
        'YXZ',
      );
      camera.fov = grid ? 57 + 12 * narrow : 55;
      camera.updateProjectionMatrix();
    } else {
      // Lower the helmet with the chassis even when camera roll is disabled.
      const lean = pose[P.ROLL];
      const tuck = smooth(0.4, 1.1, Math.abs(lean)) * Math.min(1, bike.drift * 2);
      const offset = (.58 * tuck + (steady ? 0 : .17 * (1 - tuck))) * Math.sin(lean);
      this.head.set(
        pose[P.X] + Math.cos(pose[P.YAW]) * offset,
        pose[P.Y] + 0.91 - 0.67 * tuck,
        pose[P.Z] - Math.sin(pose[P.YAW]) * offset,
      );
      this.rig.fovBase = !steady && (session.neon?.boostLeft || session.neon?.gateActive) ? 50 : 45;
      this.rig.follow(pose, dt, terrain, course, this.head);
      camera.rotation.y -= 0.68 * tuck * Math.atan2(pose[P.VL], Math.max(v, 4));
      // Turn the rider's gaze a few degrees into a bend, independently of
      // the bars. The fork compresses under braking and relaxes on release.
      const here = bike.proj.s;
      const ahead = session.onCauseway ? 0 : wrapPi(course.yawAt(here + v * 0.85) - course.yawAt(here));
      this.look = damp(this.look, clamp(ahead * 0.3, -0.095, 0.095), 8, dt);
      if (!steady) {
        camera.rotation.y += this.look;
        camera.position.y -= this.load.dive * 0.032;
        camera.rotation.x -= this.load.dive * 0.035;
      }
      if (steady) camera.rotation.z = 0;
      camera.rotation.x = 0.044 + camera.rotation.x * (steady ? 0.76 : 1);
    }
    const riding = !session.fall.active && !menu;
    const daze = smooth(0, .32, session.fall.elapsed) * smooth(0, .6, session.fall.dazeLeft);
    if (daze && !steady) {
      camera.rotation.z += .038 * daze * Math.sin(session.fall.elapsed * 4.6);
    }
    if (riding && !this.motion.matches) {
      rider.applyWind(camera, time, v, third, this.calm, Math.abs(routeEffects.crosswind));
    }
    if (riding && !steady) {
      this.load.apply(camera, time, third, pose[P.RPM]);
      camera.rotation.z -= 0.05 * this.bump;
      if (course.def.id === 'COAST') camera.rotation.z += routeEffects.crosswind * 0.022 * smooth(5, 18, v);
      if (!third) {
        camera.rotation.z += 0.036 * action.x;
        camera.rotation.y -= 0.074 * action.x;
      }
      const contact = this.roadPulse * (third ? 0.48 : 1);
      camera.position.y += Math.sin(time * 48) * 0.012 * contact;
      camera.rotation.x += Math.sin(time * 36 + 0.4) * 0.011 * contact;
      camera.rotation.z += this.roadSide * Math.sin(time * 30) * 0.016 * contact;
    }
    this.bump = damp(this.bump, 0, 12, dt);
    this.roadPulse = damp(this.roadPulse, 0, 6.5, dt);
    const low = this.scale < 0.62 || (!this.autoScale && this.scale < 1);
    this.limitedVision = weather.update(
      time,
      v / 26,
      pose[P.STEER],
      session.wet,
      steady,
      low,
      conditions,
      third,
      land,
      light,
      helmet,
      routeEffects.dust,
      routeEffects.crosswind,
      daze,
    );
    applyLighting(road, bike, light, this.world.competitors.pack, session.fall.active);
    this.world.scenery(time);
    road.showAt(session.course.startS + session.distance);
    const mat = road.material;
    mat.uniforms.rainAmount.value = conditions.rain;
    mat.uniforms.sunAmount.value = conditions.clear;
    mat.uniforms.fogColor.value.copy(weather.fogColor);
    mat.uniforms.fogDensity.value = weather.fogDensity;
    mat.uniforms.t.value = time;
    // In performance mode use the shader sky for puddles instead of drawing
    // the entire world a second time. Keep real reflections for course previews.
    const mirror = menu || !low;
    mat.uniforms.useMirror.value = Number(mirror);
    // Neon samples the city in screen space. Reusing an old camera view
    // makes bright reflections jump across the deck every third frame.
    const refresh = menu ? time - this.staticTime > 0.5 : !!session.neon || this.frame % 3 === 0;
    if (mirror && (this.staticTime < 0 || (!paused && refresh))) {
      this.staticTime = time;
      reflection.copy(camera);
      reflection.rotation.x = -camera.rotation.x;
      reflection.rotation.z = -camera.rotation.z;
      reflection.position.y = 2 * (pose[P.Y] - 0.62) - camera.position.y;
      weather.rain.visible = weather.sea.visible = road.visible = false;
      this.world.ghost.hide();
      renderer.setRenderTarget(this.target);
      renderer.clear();
      renderer.render(scene, reflection);
      renderer.setRenderTarget(null);
      weather.rain.visible = road.visible = true;
      weather.sea.visible = !land;
    }
    this.showRival();
    this.world.ink.draw(camera, chase.fallFocus, session.fall, this.steadyRemount);
    renderer.clear();
    renderer.render(scene, camera);
    this.world.ink.hide();
    if (!third)
      this.bars.draw(renderer, camera.aspect, {
        speed: bike.speed * 3.6,
        gear: bike.gear,
        rpm: pose[P.RPM],
        steer: pose[P.STEER],
        roll: pose[P.ROLL],
        brake: pose[P.BRK],
        dive: this.load.dive,
        drive: steady ? 0 : this.load.drive,
        calm: steady,
        wet: session.wet,
        slide: pose[P.SLIDE],
        contact: this.steadyRemount ? 0 : this.roadPulse,
        action,
        time,
      });
    this.frame++;
  }
}
