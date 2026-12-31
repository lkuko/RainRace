import { bridgeReach, NEON_BRIDGE } from '../world/neon-bridge';
import * as T from 'three';
import { clamp, damp, lerp, rng, smooth, wrapPi } from '../core/math';
import type { Session } from '../race/session';
import { SLIDE_DURATION, type FallState } from '../race/fall';
import type { Combat } from '../race/combat';
import { SAG, WHEELBASE, type Bike } from '../sim/bike';
import { POSE as P, ridingPose, type Pose } from '../sim/pose';
import { playerGeometry } from './ghost-rider';
import type { RiderKit } from './rider-v6';
import type { Motorcycle } from '../data/motorcycle';
import { RiderMotion, V6_FRONT, V6_REAR } from './rider-motion';
import { remount } from './remount';
import { SwingTrail } from './swing-trail';
import { PAINTS } from '../data/paint';
import { celLighting } from './cel';
import { coastOffset } from '../world/coast';
import { NEON } from '../world/neon';
import { mainWidth, roadCentre, FORK_WIDTH } from '../world/fork';

const HALF = WHEELBASE / 2;

export function riderPaint(color: string, motion: RiderMotion) {
  const uniforms = {
    wheels: { value: new T.Vector2() },
    compression: { value: new T.Vector2() },
    lean: { value: 0 },
    release: { value: 0 },
    crouch: { value: 1 },
    bodyPose: { value: new T.Matrix4() },
    action: { value: motion.action },
    joints: { value: motion.joints },
    stopLight: { value: 0 },
    bounce: { value: 0 },
    paintColor: { value: new T.Color(color) },
    night: { value: 0 },
  };
  const paint = new T.MeshPhongMaterial({
    vertexColors: true,
    specular: 0x272b30,
    shininess: 36,
  });
  // Use Three's lighting and fog. Panels, reflective tape, rear LED and
  // headlamp each have a separate mask channel in this single draw.
  paint.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      `
      attribute vec3 hub;
      #ifdef SPORT
        attribute vec3 tucked, tuckNormal;
        uniform float crouch;
      #endif
      attribute vec4 finishMask;
      uniform vec3 paintColor;
      uniform float stopLight, night;
      varying vec3 riderEmission;
      uniform vec2 wheels, compression;
      uniform float lean, release;
      uniform mat4 bodyPose;
      uniform vec3 action;
      uniform mat4 joints[10];
      mat2 rotateWheel(float a) {
        return mat2(cos(a),sin(a),-sin(a),cos(a));
      }
    ` +
      shader.vertexShader
        .replace(
          '#include <color_vertex>',
          `
      #include <color_vertex>
      vColor.rgb = mix(vColor.rgb,paintColor,finishMask.x);
      riderEmission = finishMask.z * (vec3(.46,.004,.001) + stopLight*vec3(.74,.105,.05));
      riderEmission += night * (vColor.rgb*(.10*finishMask.x + .44*finishMask.y)
                              + vec3(1.1,1.35,1.5)*finishMask.w);
    `,
        )
        .replace(
          '#include <beginnormal_vertex>',
          `
      #include <beginnormal_vertex>
      vec3 posed = position;
      #ifdef SPORT
        posed = mix(position, tucked, crouch);
        objectNormal = normalize(mix(objectNormal, tuckNormal, crouch));
      #endif
      mat2 spin = rotateWheel(hub.y < 0. ? -wheels.x : -wheels.y);
      if (hub.z>0.) objectNormal.yz = spin * objectNormal.yz;
      if (hub.z<0. && release>0.) {
        int segment = int(hub.x) + (hub.z == -2. ? 3 : 0) + (position.x < 0. ? 5 : 0);
        mat4 bone = hub.z == -1. ? bodyPose : joints[segment];
        if (hub.y > 0.) {
          mat4 parent = hub.x == 0. ? bodyPose : joints[segment - 1];
          bone = bone * (1. - hub.y) + parent * hub.y;
        }
        posed = (bone*vec4(posed,1.)).xyz;
        objectNormal = mat3(bone)*objectNormal;
      } else if ((hub.z == -3. && action.x * position.x > 0.) ||
                 (hub.z == -2. && action.y > 0. && position.x > 0.)) {
        int segment = int(hub.x) + (hub.z == -2. ? 3 : 0);
        mat4 swing = joints[segment];
        if (hub.y > 0.) {
          mat4 parent = hub.x == 0. ? mat4(1.) : joints[segment - 1];
          swing = swing * (1. - hub.y) + parent * hub.y;
        }
        posed = (swing*vec4(posed,1.)).xyz;
        objectNormal = mat3(swing)*objectNormal;
      }
    `,
        )
        .replace(
          '#include <begin_vertex>',
          `
      #include <begin_vertex>
      if (hub.z>0.) {
        transformed.yz = hub.xy + spin * (position.yz - hub.xy);
      } else if (hub.z<0. && release>0.) {
        transformed = posed;
      } else {
        transformed = posed;
        float fork = smoothstep(-.74,.74,posed.z);
        transformed.y -= mix(compression.x,compression.y,fork) * smoothstep(.34,.86,posed.y);
        // Brace above the handlebars and keep the helmet more upright
        // than the chassis when rounding a bend.
        transformed.x -= lean * smoothstep(1.12,1.81,posed.y);
      }
    `,
        );
    shader.fragmentShader =
      'varying vec3 riderEmission;\nuniform float bounce;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
      #include <color_fragment>
      totalEmissiveRadiance += riderEmission;
    `,
      );
    shader.fragmentShader = celLighting(shader.fragmentShader, true);
  };
  return { paint, uniforms };
}

export function solidRider(color = PAINTS[0].color, number = 1, kit?: RiderKit, motorcycle: Motorcycle = 'classic') {
  const motion = new RiderMotion(number);
  const { paint, uniforms } = riderPaint(color, motion);
  paint.forceSinglePass = true;
  let skin = playerGeometry(number, kit, motorcycle);
  const mesh = new T.Mesh(skin.geometry, paint);
  function fit() {
    motion.sport = mesh.geometry.hasAttribute('tucked');
    paint.defines = motion.sport ? { SPORT: 1 } : {};
    if (kit) paint.side = T.DoubleSide;
    paint.needsUpdate = true;
    skin.setHelmet(motion.helmet);
  }
  fit();
  function setMotorcycle(next: Motorcycle) {
    if (!kit || next === motorcycle) return;
    const previous = mesh.geometry;
    skin = playerGeometry(number, kit, next);
    mesh.geometry = skin.geometry;
    motorcycle = next;
    fit();
    previous.dispose();
  }
  return { mesh, uniforms, motion, setHelmet: (on: boolean) => skin.setHelmet(on), setMotorcycle,
    get skin() { return skin; } };
}

export function brakeGlow() {
  const disk = new T.Mesh(
    new T.PlaneGeometry(0.52, 0.36),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      uniforms: { strength: { value: 0 } },
      vertexShader: `
      varying vec2 p;
      void main(){
        p=uv*2.-1.;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
      fragmentShader: `
      uniform float strength;
      varying vec2 p;
      void main(){
        float halo=exp(-4.*dot(p,p))*(1.-smoothstep(.68,1.,length(p)));
        gl_FragColor=vec4(1.,.1,.045,halo*strength);
      }`,
    }),
  );
  disk.renderOrder = 5;
  return disk;
}

export function shadow() {
  const geometry = new T.PlaneGeometry(2.25, 3.2, 4, 10).rotateX(-Math.PI / 2);
  const m = new T.Mesh(
    geometry,
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      uniforms: { weight: { value: 1 }, down: { value: 0 } },
      vertexShader: `
      varying vec2 footprint;
      void main(){
        footprint = position.xz;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
      fragmentShader: `
      varying vec2 footprint;
      uniform float weight, down;
      void main(){
        vec2 base = footprint*vec2(1.9,1.08);
        vec2 wheel = vec2(footprint.x,abs(footprint.y)-.74)*vec2(5.,3.);
        float shade = weight*(.53*exp(-dot(base,base))+.52*(1.-down)*exp(-dot(wheel,wheel)));
        gl_FragColor=vec4(.015,.024,.039,shade*(1.-smoothstep(1.3,1.6,abs(footprint.y))));
      }`,
    }),
  );
  m.renderOrder = 2;
  return m;
}

export function roosterTail() {
  const rand = rng(6169);
  const seeds = new Float32Array(3 * 180);
  for (let i = 0; i < seeds.length; i++) seeds[i] = rand.next();
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(seeds, 3));
  const points = new T.Points(
    geometry,
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        seconds: { value: 0 },
        power: { value: 0 },
        amount: { value: 0 },
        impact: { value: -1 },
        gravel: { value: 0 },
        sparks: { value: 0 },
      },
      vertexShader: `
      uniform float seconds, power, amount, impact;
      varying float alpha;
      void main(){
        float age=fract(position.x+seconds*(3.+1.5*position.y));
        float span=position.z*2.-1.;
        float burst=(.7+.3*position.y)*age*power;
        vec3 drop=vec3(span*(.13+1.23*burst),
            .075+burst*(1.6+1.3*position.y)-2.55*age*age,
            .93+burst*1.9);
        if (impact>=0.) {
          // One ballistic burst of gravel or puddle spray at bar impact.
          age=impact-.11*position.x;
          float lift=(1.2+2.5*position.y)*power;
          drop=vec3(span*age*3.1,.05+age*(lift-4.9*age),age*power*(1.+position.x*3.));
        }
        gl_Position=projectionMatrix*modelViewMatrix*vec4(drop,1.);
        gl_PointSize=1.5+position.z*2.5+age*4.;
        alpha=amount*(1.-age)*(.4+.5*position.y);
        if (impact>=0.) {
          gl_PointSize*=1.25+1.65*position.x;
          alpha*=1.5;
        }
        if (age<0. || drop.y<0.) alpha=0.;
      }`,
      fragmentShader: `
      varying float alpha;
      uniform float gravel, impact, sparks;
      void main(){
        if (impact>=0.) {
          vec2 p=abs(gl_PointCoord-.5);
          float edge=p.x+1.7*p.y;
          vec3 chip=mix(vec3(.67,.91,1.), vec3(1.,.74,.31), gravel);
          gl_FragColor=vec4(mix(chip, vec3(.04,.04,.09), smoothstep(.28,.4,edge)), alpha * (1.-smoothstep(.39,.5,edge)));
          return;
        }
        float radius=length(gl_PointCoord-.5);
        if(sparks>0.){
          vec3 core=mix(vec3(1.,.48,.11),vec3(.14,.96,1.),sparks-1.);
          gl_FragColor=vec4(core+vec3(.55)*exp(-radius*7.),alpha*(1.-smoothstep(.01,.48,radius)));
          return;
        }
        gl_FragColor=vec4(mix(vec3(.84,.92,.96),vec3(.65,.54,.39),gravel),alpha*(1.-smoothstep(.09,.5,radius)));
      }`,
    }),
  );
  points.frustumCulled = false;
  points.renderOrder = 6;
  return points;
}

export class RiderModel {
  private readonly trail?: SwingTrail;
  private readonly root = new T.Group();
  private readonly actor;
  private readonly light = brakeGlow();
  private readonly contact = shadow();
  private readonly bodyShadow = shadow();
  private readonly body = new T.Object3D();
  private readonly support = new T.Vector3();
  private readonly riderPoint = { s: 0, d: 0, i: 0 };
  private readonly drops = roosterTail();
  protected readonly bikePoint = { s: 0, d: 0, i: 0 };
  readonly fallFocus = new T.Vector3();
  protected fallLane = 0;
  protected bridgeLift = 0;
  protected rollScale = 1;
  private spray = 0;
  private elapsed = 0;
  private readonly rotation = new T.Vector2();

  constructor(scene: T.Scene, number = 1, kit?: RiderKit, motorcycle?: Motorcycle) {
    this.actor = solidRider(undefined, number, kit, motorcycle);
    this.root.name = number === 1 ? 'Chase rider' : 'AI ' + number;
    if (number !== 1) this.actor.mesh.material.transparent = true;
    this.root.visible = false;
    this.actor.mesh.add(this.light);
    this.root.add(this.actor.mesh, this.contact, this.drops, this.bodyShadow);
    scene.add(this.root);
    if (number === 1) this.trail = new SwingTrail(scene);
  }

  setPaint(color: string) {
    this.actor.uniforms.paintColor.value.set(color);
  }

  get skin() { return this.actor.skin; }
  setMotorcycle(value: Motorcycle) { this.actor.setMotorcycle(value); }

  setLighting(dusk: number, night: number) {
    this.actor.uniforms.night.value = Math.min(1, night + 0.32 * dusk);
  }

  reset() {
    this.elapsed = this.spray = 0;
    this.rotation.set(0, 0);
    this.rollScale = 1;
    this.setCombat(undefined, 0, false);
    this.hide();
  }

  hide() {
    this.root.visible = false;
    this.trail?.reset();
    this.actor.uniforms.bounce.value = 0;
  }

  setCombat(combat: Combat | undefined, kick: number, fallen: boolean, dt = 0) {
    const { motion, setHelmet } = this.actor;
    motion.update(combat, kick, fallen, dt);
    setHelmet(motion.helmet);
    return motion;
  }

  headTop(point: T.Vector3) {
    if (!this.root.visible) return false;
    const { mesh, uniforms, motion } = this.actor;
    const y = (motion.helmet ? 1.8 : 1.766) - (motion.sport ? .298 * uniforms.crouch.value : 0);
    point.set(0, y, -0.17);
    if (uniforms.release.value > 0) point.applyMatrix4(uniforms.bodyPose.value);
    else {
      const { x, y: rear } = uniforms.compression.value;
      point.y -= lerp(x, rear, smooth(-0.74, 0.74, point.z));
      point.x -= uniforms.lean.value * smooth(1.12, 1.81, y);
    }
    mesh.localToWorld(point);
    return true;
  }

  animate(bike: Bike, pose: Pose, dt: number, calm: boolean, opacity = 1, fall?: FallState,
    bridgeLift = bike.terrain.bridgeLift) {
    const c = bike.course;
    this.bridgeLift = bridgeLift;
    this.actor.mesh.material.opacity = opacity;
    this.root.visible = true;
    if (fall?.active) return this.tumble(bike, pose, fall, calm, opacity);
    this.trail?.reset();
    this.actor.uniforms.bounce.value = 0;
    this.bodyShadow.visible = false;
    this.actor.uniforms.release.value = 0;
    this.actor.uniforms.crouch.value = 1;
    const x = pose[P.X],
      z = pose[P.Z],
      v = Math.max(0, pose[P.VT]);
    const { s, d } = c.project(x, z, bike.proj.i, this.bikePoint, 4);
    const yaw = pose[P.YAW],
      roll = pose[P.ROLL] * this.rollScale;
    const { ground, groundPitch, lift, pitch } = ridingPose(
      c, s, d, yaw, pose[P.Y], pose[P.PITCH], !!pose[P.GF], !!pose[P.GR], bridgeLift,
    );
    const { mesh, uniforms } = this.actor;
    mesh.position.set(x, ground + lift + 0.006, z);
    mesh.rotation.set(pitch, yaw, -roll, 'YXZ');
    this.spinWheels(pose);
    uniforms.compression.value.set(clamp(pose[P.CF] - SAG, -0.04, 0.06), clamp(pose[P.CR] - SAG, -0.04, 0.06));
    uniforms.lean.value = roll * 0.26 + 0.12 * uniforms.action.value.x - 0.11 * pose[P.FLINCH];
    const braking = Math.max(pose[P.BRK], pose[P.SLIDE]);
    uniforms.stopLight.value = braking;
    this.tailLamp();
    this.light.material.uniforms.strength.value = opacity * (0.16 + 0.21 * uniforms.night.value + 0.78 * braking);

    // Conform a small contact patch to the cambered surface instead of
    // projecting a horizontal decal through a hill or over loose ground.
    const hover = smooth(0, 0.85, lift);
    this.footprint(this.contact, c, s, d, yaw, opacity * (1 - 0.3 * hover), hover, 1 + 0.42 * hover);

    this.elapsed += dt;
    const speed = smooth(1, 25, v);
    const loose = bike.surface === 'SAND' ? 0.58 : bike.surface === 'SCREE' ? 0.78 : 0;
    const surge = c.def.id === 'NEON' && bike.drive > 1;
    const dirt = surge ? .98 : Math.max(loose * Math.min(1, bike.spinUp * 1.4 + 0.2), 0.82 * bike.drift);
    const sprayTarget = !pose[P.GR] ? 0 : Math.sqrt(speed) * (bike.wetRear > 0 ? 1 : dirt);
    this.spray = damp(this.spray, sprayTarget, sprayTarget > this.spray ? 24 : 12, dt);
    this.drops.visible = this.spray > 0.025;
    if (this.drops.visible) {
      const u = this.drops.material.uniforms;
      u.sparks.value = c.def.id === 'NEON' ? (surge ? 2 : 1) : 0;
      // Leave the last spray at takeoff while the airborne bike pulls away.
      if (pose[P.GR]) {
        this.drops.position.set(x, ground + 0.006, z);
        this.drops.rotation.set(groundPitch, yaw, 0, 'YXZ');
        u.gravel.value = Number(bike.wetRear <= 0);
      }
      u.seconds.value = this.elapsed;
      u.impact.value = -1;
      u.amount.value = opacity * this.spray * (calm ? 0.44 : 0.9);
      u.power.value = 0.5 + 0.5 * speed;
    }

    return ground + lift;
  }

  private tailLamp() {
    const { motion, uniforms } = this.actor;
    this.light.position.set(0, (motion.sport ? .955 : .908) - uniforms.compression.value.y, motion.sport ? .886 : .929);
  }

  private spinWheels(pose: Pose, slide = 0) {
    const { uniforms, motion } = this.actor;
    const wheels = uniforms.wheels.value;
    if (!motion.sport) {
      wheels.set(pose[P.WF] + slide / .352, pose[P.WR] + slide / .342);
      return;
    }
    // Snapshots wrap at ten turns. Unwrap before converting travel to the
    // smaller road tyres, or the spokes jump each time the counter rolls over.
    const period = 62.83185;
    const turn = (angle: number, last: number) => angle + period * Math.round((last - angle) / period);
    const r = this.rotation;
    r.set(turn(pose[P.WF], r.x), turn(pose[P.WR], r.y));
    wheels.set((r.x * .352 + slide) / V6_FRONT, (r.y * .342 + slide) / V6_REAR);
  }

  private footprint(
    decal: ReturnType<typeof shadow>,
    c: Bike['course'],
    s: number,
    d: number,
    yaw: number,
    opacity: number,
    down: number,
    width = 1,
    length = 1,
  ) {
    // A contact decal must never stretch down the open face of a jump.
    const gap = c.def.deckGap;
    decal.visible = !gap || (Math.abs(s - c.startS - gap.lip) > 2 && Math.abs(s - c.startS - gap.landing) > 2);
    if (c.def.bascule && this.bridgeLift && Math.abs(s - c.startS - NEON_BRIDGE.entry - NEON_BRIDGE.span)
      < NEON_BRIDGE.span - bridgeReach(this.bridgeLift) + 2) decal.visible = false;
    if (!decal.visible) return;
    c.pointAt(s, d, decal.position);
    decal.position.y = c.surface(s, d, this.bridgeLift);
    decal.rotation.y = yaw;
    decal.scale.set(width, 1, length);
    decal.material.uniforms.weight.value = opacity;
    decal.material.uniforms.down.value = down;
    const offset = wrapPi(c.yawAt(s) - yaw);
    const along = Math.cos(offset),
      across = Math.sin(offset);
    const clearance = .014 + (gap ? NEON.jumpPaintBias : 0);
    const patch = decal.geometry.getAttribute('position');
    for (let k = 0; k < patch.count; k++) {
      const side = width * patch.getX(k),
        back = length * patch.getZ(k);
      const y = c.surface(s - along * back - across * side, d + along * side - across * back, this.bridgeLift);
      patch.setY(k, y - decal.position.y + clearance);
    }
    patch.needsUpdate = true;
  }

  // Orient each body in the road frame. A tilted bike rests first on the
  // tyres, then the pegs and handguard. The rider lands on an elbow and knee.
  private groundBody(
    target: T.Object3D,
    c: Bike['course'],
    s: number,
    d: number,
    yaw: number,
    tilt: number,
    spring: number,
  ) {
    c.pointAt(s, d, target.position);
    const heading = c.yawAt(s);
    const slope = Math.atan(c.surface(s + 0.5, d, this.bridgeLift) - c.surface(s - 0.5, d, this.bridgeLift));
    const bank = Math.atan(c.surface(s, d + 0.5, this.bridgeLift) - c.surface(s, d - 0.5, this.bridgeLift));
    target.rotation.set(slope, heading, bank, 'YXZ');
    target.rotateY(wrapPi(yaw - heading));
    target.rotateZ(-tilt);
    const side = tilt < 0 ? -1 : 1;
    const sin = Math.sin(heading),
      cos = Math.cos(heading);
    let floor = c.surface(s, d, this.bridgeLift);
    const rest = (x: number, y: number, z: number, r: number) => {
      const p = this.support.set(x * side, y, z).applyQuaternion(target.quaternion);
      const road = c.surface(s - p.x * sin - p.z * cos, d + p.x * cos - p.z * sin, this.bridgeLift);
      floor = Math.max(floor, road + r - p.y);
    };
    if (target === this.body) {
      rest(0.26, 1.18, 0.03, 0.08);
      rest(0.19, 0.7, -0.04, 0.108);
      rest(0.205, 0.46, 0.32, 0.08);
      rest(0, 1.62, -0.2, 0.185);
    } else {
      const vertical = Math.abs(Math.cos(tilt));
      rest(0, 0.352, -HALF, 0.055 + 0.297 * vertical);
      rest(0, 0.342, HALF, 0.071 + 0.271 * vertical);
      rest(0.27, 0.373, 0.09, 0.018);
      rest(0.455, 1.043, -0.322, 0.03);
      rest(0.45, 1.053, -0.39, 0.055);
    }
    target.position.y = floor + 0.012 + spring;
    target.updateMatrix();
  }

  private tumble(bike: Bike, pose: Pose, fall: FallState, calm: boolean, opacity: number) {
    const c = bike.course,
      { mesh, uniforms } = this.actor;
    const { s: at, d: lane } = bike.proj;
    const origin = roadCentre(c.fork, at, lane, c.hw);
    const hw = origin ? FORK_WIDTH : mainWidth(c.fork, at, c.hw);
    const side = Math.abs(lane - origin) > hw - 1.9 ? -Math.sign(lane - origin) : fall.side;
    // Stop the slide before the rider plants a hand. Speeding up the
    // remount must never snap the bike forwards along the road.
    const t = Math.min(SLIDE_DURATION, fall.elapsed);
    const { rise, vault } = fall;
    const lift = smooth(0.34, vault ? 0.56 : 0.65, rise);
    const speed = clamp(fall.speed / 26, 0, 1);
    const hit = 0.54 - 0.22 * speed;
    const impact = smooth(0, hit, t);
    const down = impact * (1 - lift);
    const release = smooth(0.035, hit + 0.13, t);
    // Recoil away from solid obstacles during recovery.
    const stopped = fall.cause === 'rock' || fall.cause === 'bar' || fall.cause === 'rockfall' || fall.cause === 'bridge';
    const slide = stopped
      ? -0.45 * impact
      : Math.min(30, fall.speed) * 0.19 * (1 - Math.exp(-5.2 * t));
    const heading = wrapPi(pose[P.YAW] - c.yawAt(at));
    const inGap = fall.cause === 'bridge' && at > c.fork.lip && at < c.fork.landing;
    // Settle on the ravine floor, away from the steep ends of the deck.
    const s = inGap ? lerp(at, (c.fork.lip + c.fork.landing) / 2 + .5, impact) : at + slide * Math.cos(heading);
    const width = hw - 1.12;
    // A lateral impact sends the two chassis apart. At the verge the bike
    // instead stays on the shoulder while the rider slides towards the track.
    const sideways =
      stopped ? 0.62 * side : fall.cause === 'contact'
        ? 0.36 * side - Math.sin(heading) * slide * 0.2
        : -0.29 * side - Math.sin(heading) * slide * 0.45;
    const d = lerp(lane, clamp(lane + sideways, origin - width, origin + width), impact);
    this.fallLane = d;
    const road = c.yawAt(s);
    const skidYaw =
      pose[P.YAW] + wrapPi(road - side * (0.26 + 0.54 * speed) - pose[P.YAW]) * smooth(0.045, hit + 0.41, t);
    const yaw = skidYaw + wrapPi(road - skidYaw) * smooth(0.35, 0.87, rise);
    const rebound = (after: number) => speed * 0.088 * Math.max(0, Math.sin(clamp(after / 0.24, 0, 1) * Math.PI));
    const bump = rebound(fall.elapsed - hit);
    const tilt = lerp(pose[P.ROLL] * this.rollScale, side * 1.235, impact) * (1 - lift) - side * bump * 1.3;
    this.groundBody(mesh, c, s, d, yaw, tilt, bump);
    this.spinWheels(pose, slide);
    // Rear shock takes the rider's weight first. The fork follows, then
    // both unload before handing the live suspension back to the sim.
    const shock = (u: number) =>
      smooth(0.825, 0.88, u) * smooth(0.95, 0.88, u) - 0.23 * smooth(0.91, 0.954, u) * smooth(0.99, 0.954, u);
    const load = vault ? 0.06 : 0.032;
    uniforms.compression.value.set(0.58 * load * shock(rise - 0.01), load * shock(rise));
    uniforms.stopLight.value = 1 - impact;
    uniforms.lean.value = 0;
    this.tailLamp();
    this.light.material.uniforms.strength.value = opacity * (0.24 + 0.42 * uniforms.stopLight.value);

    // A rider separates at the grips. The boots lag the chassis as friction
    // arrests the body, then the bike continues a short distance on its side.
    const lag = smooth(0.07, hit + 0.34, t);
    const riderS = s - (0.94 + 0.4 * speed) * lag;
    const riderD = lerp(d, clamp(d + 0.36 * side, origin - hw + 1.88, origin + hw - 1.88), release);
    const riderYaw = yaw + wrapPi(road - side * 0.31 - yaw) * release;
    const roll = lerp(pose[P.ROLL], side * 1.61, release);
    this.groundBody(this.body, c, riderS, riderD, riderYaw, roll, rebound(fall.elapsed - hit - 0.13) * 0.7);
    uniforms.bodyPose.value.copy(mesh.matrix).invert().multiply(this.body.matrix);
    remount(
      uniforms.bodyPose.value,
      uniforms.joints.value,
      uniforms.compression.value,
      rise,
      vault,
      release,
      side,
      tilt,
      mesh.position.y - c.surface(s, d, this.bridgeLift) - 0.012,
    );
    uniforms.release.value = rise >= 1 - 1e-8 ? 0 : release;
    uniforms.crouch.value = 1 - release * smooth(.99, .8, rise);
    uniforms.bounce.value = smooth(0.18, 0.52, rise) * (vault ? 1 : 0.34);
    if (vault && !calm) this.trail?.draw(mesh, uniforms.joints.value, side, rise, wrapPi(skidYaw - road), tilt);
    else this.trail?.reset();
    this.footprint(this.contact, c, s, d + 0.43 * down * side, yaw, opacity, down, 1 + 0.34 * down);
    const centre = this.support.set(0, 1.17, 0.035).applyMatrix4(uniforms.bodyPose.value).applyMatrix4(mesh.matrix);
    const shade = opacity * release * (1 - smooth(0.39, vault ? 0.69 : 0.79, rise));
    this.bodyShadow.visible = shade > 0;
    if (this.bodyShadow.visible) {
      const p = c.project(centre.x, centre.z, bike.proj.i, this.riderPoint, 12);
      const stand = smooth(0, 0.33, rise);
      this.footprint(
        this.bodyShadow,
        c,
        p.s,
        p.d,
        riderYaw + ((1 - stand) * Math.PI) / 2,
        shade,
        1,
        0.78,
        0.76 - stand * 0.21,
      );
    }
    this.spray = 0;
    const age = fall.elapsed - hit + 0.04;
    this.drops.visible = age >= 0 && age < 0.87;
    if (this.drops.visible) {
      this.drops.position.copy(this.contact.position);
      this.drops.rotation.set(0, road, 0);
      const u = this.drops.material.uniforms;
      u.impact.value = age;
      u.gravel.value = bike.wetFront || bike.wetRear ? 0 : 1;
      u.power.value = 0.48 + 0.52 * speed;
      u.amount.value = opacity * (calm ? 0.35 : 0.78) * (1 - smooth(0.45, 0.84, age));
    }
    const focusS = s - 0.75 * lag,
      focusD = d + 0.7 * side * release;
    c.pointAt(focusS, focusD, this.fallFocus);
    this.fallFocus.y = c.surface(focusS, focusD, this.bridgeLift) + lerp(1.12, 0.34, release);
    centre.lerp(mesh.position, 0.44);
    centre.y += 0.27;
    this.fallFocus.lerp(centre, smooth(0, 0.35, rise));
    return this.fallFocus.y;
  }
}

export class Chase extends RiderModel {
  private readonly cameraPoint = { s: 0, d: 0, i: 0 };
  private readonly aim = new T.Vector3();
  private fresh = true;
  private yaw = 0;
  private gaze = 0;
  private slope = 0;
  private fov = 58;
  private bank = 0;

  override reset() {
    super.reset();
    this.fresh = true;
  }
  follow(
    camera: T.PerspectiveCamera,
    pose: Pose,
    session: Session,
    dt: number,
    calm: boolean,
    pairedFall?: T.Vector3,
  ) {
    const { course: c, terrain } = session.bike;
    if (!session.fall.active) {
      // Soften steering in the chase view only. Keep the full tuck beneath
      // low beams, in a committed drift and during airborne tricks.
      let tuck = Math.max(session.bike.drift, smooth(.02, .16, pose[P.AIR]));
      const { s, d } = session.bike.proj;
      for (const bar of c.bars) {
        const across = (bar.tip - d) * bar.side;
        tuck = Math.max(tuck, smooth(8, 2, Math.abs(bar.s - s)) * smooth(1.8, .6, across));
      }
      const scale = lerp(.68, 1, tuck);
      // Ease back to the normal range when the tyres touch down.
      this.rollScale = this.fresh || scale >= this.rollScale ? scale : damp(this.rollScale, scale, 12, dt);
    }
    const riderY = this.animate(session.bike, pose, dt, calm, 1, session.fall);
    if (session.fall.active) {
      // Follow the slide from the lane itself. The horizon stays level,
      // including when the helmet view hands off to this camera.
      const { rise, vault, elapsed } = session.fall;
      const offset = session.lateral;
      const side = Math.abs(offset) > c.hw - 1.9 ? -Math.sign(offset) : session.fall.side;
      // Decide which side has space from the chassis after the slide.
      // The aim point follows the swinging rider and can cross the centre.
      const viewSide = this.fallLane * side > 0.65 ? -side : side;
      const close = vault && !calm ? smooth(0.34, 0.6, rise) : 0;
      this.aim.copy(this.fallFocus);
      if (pairedFall) this.aim.lerp(pairedFall, 0.5 * (1 - close));
      const { s, d } = c.project(this.aim.x, this.aim.z, session.bike.proj.i, this.cameraPoint, 13);
      const pan = calm ? 0 : smooth(0.06, 0.97, elapsed);
      // Frame both sliding bikes after a hard contact. Narrow displays need
      // more room for the riders separating towards opposite sides.
      const narrow = 1 - smooth(0.5, 1.2, camera.aspect);
      const spread = pairedFall ? this.aim.distanceTo(this.fallFocus) : 0;
      // Push in on the crouch. The two recoveries have identical cameras
      // until the last possible Q tap, even on a frame that changes moves.
      const mount = smooth(0, 0.51, rise);
      const push = calm ? 0 : mount * (pairedFall ? close : 1) * (1 - narrow * 0.64);
      const swing = calm || !vault ? 0 : smooth(0.34, 0.83, rise);
      const land = smooth(0.81, 0.875, rise) * smooth(1, 0.875, rise);
      const wide = 5.25 + 1.22 * narrow + spread * (0.84 + 1.15 * narrow) - push * 1.16;
      const radius = lerp(wide, 3.32 - 0.19 * land, close);
      // Pass the side of the bike at the apex to see both boots clear the
      // seat, then catch the compression from the front quarter.
      const pickup = (pairedFall ? 0 : 0.15 * pan * side) + 0.46 * push * viewSide;
      // In reduced motion use one fixed three-quarter view throughout
      // the pickup. Avoid panning across a second bike in a shared fall.
      const tripod = calm && !pairedFall;
      const orbit = tripod ? .67 * side : lerp(pickup, 2.21 * viewSide, swing);
      const lane = d + radius * Math.sin(orbit);
      const back = s - radius * Math.cos(orbit);
      c.pointAt(back, lane, camera.position);
      const height = tripod ? 1.95 : 2.78 + 0.52 * pan + spread * 0.6 - push * (1.65 + 0.09 * land);
      camera.position.y = terrain.height(camera.position.x, camera.position.z) + lerp(height, 0.84 - 0.17 * land, close);
      this.aim.y -= close * (0.1 + (side === viewSide ? 0.11 : 0) * smooth(0.8, 0.66, rise));
      camera.rotation.order = 'YXZ';
      camera.lookAt(this.aim);
      camera.rotation.z = 0;
      const lens = (tripod ? 51+19*narrow : (calm ? 61 : 62 - push * 11) + narrow * (10 - 6 * mount));
      const angle = 47 - 3 * land + (side === viewSide ? 0 : 4 * smooth(0.84, 0.73, rise));
      // In portrait, fit the wheels across the width rather than cropping
      // the tires to match the vertical extent of a landscape viewport.
      const lensScale = Math.max(1, 1.07 / camera.aspect);
      const closeFov = T.MathUtils.radToDeg(2 * Math.atan(Math.tan(T.MathUtils.degToRad(0.5 * angle)) * lensScale));
      camera.fov = lerp(lens, closeFov, close);
      camera.near = 0.12;
      camera.updateProjectionMatrix();
      this.fresh = true;
      return;
    }
    const { s } = this.bikePoint;
    const x = pose[P.X],
      z = pose[P.Z],
      yaw = pose[P.YAW],
      roll = pose[P.ROLL] * this.rollScale,
      v = Math.max(0, pose[P.VT]);
    const speed = smooth(1, 25, v);
    // Ease heading in the tyre velocity frame. The lens looks slightly
    // through the turn, while the camera itself trails the bike.
    const travel = yaw - 0.54 * Math.atan2(pose[P.VL], Math.max(v, 4));
    const update = (old: number, value: number, rate: number) => (this.fresh ? value : damp(old, value, rate, dt));
    const heading = wrapPi(travel - this.yaw);
    this.yaw = wrapPi(this.yaw + update(0, heading, calm ? 5 : 7));
    const m = s - c.startS;
    const causeway = session.onCauseway;
    const turn = wrapPi((causeway ? -Math.PI / 2 : c.yawAt(s + v * 0.81)) - this.yaw);
    this.gaze = update(this.gaze, clamp(turn * 0.19, -0.075, 0.075), 6);
    // The recovery lane is six metres below the opening. Keep the gaze
    // level with the far lip instead of pitching down to that lower deck.
    const gap = c.def.deckGap;
    const vault = gap && m >= gap.lip - 9 && m <= gap.landing + 6;
    // Follow the crest rather than measuring a slope down into open air.
    // A fast launch can sail well beyond the far hinge. Follow the rider
    // until touchdown instead of cutting to the road eight metres past it.
    const crossing = c.def.bascule && m >= NEON_BRIDGE.entry - 8 &&
      (m <= NEON_BRIDGE.end + 8 || (this.bridgeLift > 0 && m < NEON.B && pose[P.AIR] > 0));
    const deckAt = (at: number) => {
      const h = c.surface(at, 0, this.bridgeLift);
      return crossing && h < 0 ? this.bridgeLift : h;
    };
    const grade = vault ? 0 : crossing
      ? clamp(Math.atan2(deckAt(s + 8) - deckAt(s - 5), 13), -.22, .24)
      : causeway
      ? Math.atan2(c.surface(s + 8, coastOffset(m + 8)) - c.surface(s - 5, coastOffset(m - 5)), 13)
      : Math.atan2(c.surface(s + 8, 0, this.bridgeLift) - c.surface(s - 5, 0, this.bridgeLift), 13);
    this.slope = update(this.slope, grade, 8);
    this.bank = update(this.bank, calm ? 0 : -roll * 0.062, 5);
    this.fov = update(this.fov, calm ? 61 : 57.5 + speed * 6.5 + (session.neon?.boostLeft ? 5 : 0), 4.5);
    const distance = calm ? 5.25 : 5.08 + speed * 0.27;
    const height = 2.63 + speed * 0.27;
    // Follow part of the flight arc so the shadow and wheel clearance stay
    // in frame. Ease across the downslope as the tyres regain contact.
    const floor = c.surface(s, this.bikePoint.d, this.bridgeLift);
    // A short jump changes contact decks in the air. Follow the rider
    // down so the trailing camera doesn't cut through the launch slab.
    const catching = session.neon?.path === 'catch' && m < NEON.landing - NEON.lip + 6;
    const roadY = crossing ? riderY : catching ? Math.max(floor, riderY) : vault ? c.surface(c.startS + gap.landing, 0, this.bridgeLift)
      : causeway ? floor : Math.max(floor, c.sample(c.y, s) - .5);
    this.aim.y = update(this.aim.y, lerp(roadY, riderY, 0.48), 12);
    // Limit the vertical lag during a steep ascent or descent. Otherwise
    // the helmet or rear wheel can leave the frame near the hinges.
    if (crossing) this.aim.y = clamp(this.aim.y, riderY - .35, riderY + .35);
    const pos = camera.position;
    pos.set(
      x + distance * Math.sin(this.yaw),
      this.aim.y + height - distance * Math.sin(this.slope),
      z + distance * Math.cos(this.yaw),
    );
    pos.y = Math.max(pos.y, terrain.height(pos.x, pos.z) + 1.5);
    const facing = Math.atan2(pos.x - x, pos.z - z);
    camera.rotation.set(-0.13 + this.slope, facing + this.gaze, this.bank, 'YXZ');
    camera.fov = this.fov;
    camera.near = 0.12;
    camera.updateProjectionMatrix();
    this.fresh = false;
  }
}
