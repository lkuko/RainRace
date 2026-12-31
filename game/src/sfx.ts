import type { SurfaceKind } from './data/tracks';
import type { Pack } from './race/pack';
import { LIGHT_RAIN } from './race/climate';
import { NEON_BRIDGE, type NeonBridgeState } from './world/neon-bridge';
import { chainPitch, chainRun } from './world/neon-chain';

/** All sources are generated after a user gesture. No samples, worklets or network requests. */
const unit = (v: number) => Math.min(1, Math.max(0, v));
type HoistState = Pick<NeonBridgeState, 'angle' | 'left' | 'mode'>;
const winding = (mode: HoistState['mode']) => mode === 'raising' || mode === 'lowering';

function makeGraph(ctx: AudioContext) {
  function gain(to: AudioNode, value: number) {
    const node = ctx.createGain();
    node.gain.value = value;
    node.connect(to);
    return node;
  }

  // A soft ceiling also covers simultaneous shift, splash and countdown transients.
  const master = gain(ctx.destination, 0);
  const limiter = ctx.createWaveShaper();
  const curve = new Float32Array(2049);
  for (let i = 0; i < curve.length; i++) curve[i] = 0.85 * Math.tanh(1.45 * (i / 1024 - 1));
  limiter.curve = curve;
  limiter.connect(master);
  const ride = gain(limiter, 0);
  const cut = gain(ride, 1);

  function layer(source: AudioNode, output: AudioNode, type: BiquadFilterType, hz: number, q: number) {
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = hz;
    filter.Q.value = q;
    const volume = gain(output, 0);
    source.connect(filter).connect(volume);
    return { level: volume.gain, hz: filter.frequency };
  }

  // A four-stroke single. The pipe returns a smaller, delayed pressure pulse.
  const engine = ctx.createOscillator();
  const real = new Float32Array(49),
    imag = new Float32Array(49);
  for (let h = 1; h < real.length; h++) {
    const amplitude = Math.exp(-h / 11) / Math.sqrt(0.7 + 0.18 * h);
    real[h] = amplitude * (1 + 0.43 * Math.cos(h * 1.36));
    imag[h] = amplitude * (0.22 + 0.43 * Math.sin(h * 1.36));
  }
  const waveform = ctx.createPeriodicWave(real, imag);
  engine.setPeriodicWave(waveform);
  engine.frequency.value = 14;
  const pipe = layer(engine, cut, 'lowpass', 380, -2);
  const caseRing = layer(engine, ride, 'bandpass', 740, 2.5);
  engine.start();

  // Voices share the engine timbre, with a slightly different exhaust
  // resonance per bike. Only allocate them on the first head-to-head run.
  function opponent() {
    const motor = ctx.createOscillator();
    motor.setPeriodicWave(waveform);
    const stereo = ctx.createStereoPanner?.();
    stereo?.connect(ride);
    const exhaust = layer(motor, stereo ?? ride, 'lowpass', 600, -2);
    motor.start();
    return { hz: motor.frequency, gain: exhaust.level, filter: exhaust.hz, pan: stereo?.pan };
  }
  const opponents: ReturnType<typeof opponent>[] = [];

  // Shared stereo turbulence. Sparse, independent impacts supply texture to the
  // rain and gravel. Writing through the loop boundary avoids a seam on repeat.
  function source(seconds: number, impacts = 0) {
    const n = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const samples = buffer.getChannelData(ch);
      if (!impacts) {
        for (let i = 0; i < n; i++) samples[i] = Math.random() * 2 - 1;
        continue;
      }
      for (let j = 0; j < impacts * seconds; j++) {
        const start = Math.floor(Math.random() * n);
        const amp = 0.15 + 0.85 * Math.random() ** 2;
        const length = Math.floor(ctx.sampleRate * (0.003 + Math.random() * 0.013));
        for (let i = 0; i < length; i++) {
          samples[(start + i) % n] += amp * (1 - i / length) ** 3 * (Math.random() * 2 - 1);
        }
      }
    }
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.loop = true;
    node.start();
    return node;
  }
  const air = source(2.7),
    stones = source(1.9, 155),
    drops = source(3.1, 240);
  // Combustion modulates the intake hiss so it pulses in time with the crank.
  const breathing = ctx.createGain();
  breathing.gain.value = 0.42;
  engine.connect(breathing.gain);
  air.connect(breathing);
  const intake = layer(breathing, cut, 'bandpass', 680, 0.7);
  const overrun = layer(breathing, ride, 'bandpass', 215, 1.3);
  const gearbox = layer(air, ride, 'bandpass', 1120, 1.7);
  const wind = layer(air, ride, 'bandpass', 220, 0.62);
  const hiss = layer(air, ride, 'bandpass', 4200, 0.85);
  const rain = layer(drops, ride, 'bandpass', 2650, 1.2);
  const gravel = layer(stones, ride, 'bandpass', 1150, 0.8);
  const skid = layer(air, ride, 'bandpass', 920, 1.6);
  const spray = layer(air, ride, 'bandpass', 2400, 0.54);
  const splash = layer(air, ride, 'bandpass', 660, 0.8);
  const impact = layer(air, ride, 'lowpass', 195, 1.4);
  const scrape = layer(stones, ride, 'bandpass', 1560, 0.8);
  const click = layer(air, ride, 'bandpass', 1850, 1.9);
  const swoosh = layer(air, ride, 'bandpass', 820, 0.9);

  // Allocate once, only for riders who approach the opening bridge. One shaft
  // drives both the low motor rumble and the higher gear-mesh whine.
  function makeWinch() {
    const { span, entry, trigger } = NEON_BRIDGE;
    const shaft = ctx.createOscillator();
    shaft.type = 'sawtooth';
    const motor = layer(shaft, ride, 'lowpass', 290, -1);
    const teeth = layer(shaft, ride, 'bandpass', 790, 4);
    shaft.start();
    const knock = layer(air, ride, 'bandpass', 2160, 1.4);
    // Inharmonic partials decay independently after the initial noisy strike.
    const steel = [1, 2.41, 4.73].map(ratio => {
      const tone = ctx.createOscillator();
      const volume = gain(ride, 0);
      tone.connect(volume);
      tone.start();
      return { hz: tone.frequency, level: volume.gain, ratio };
    });
    function clang(hz: number, strength: number, tail: number) {
      const t = ctx.currentTime;
      burst(knock.level, t, strength, .014);
      for (const part of steel) {
        part.hz.setValueAtTime(hz * part.ratio, t);
        burst(part.level, t, .24 * strength / Math.sqrt(part.ratio), tail / Math.sqrt(part.ratio));
      }
    }
    const slack = chainRun(span, 0).travel;
    let left = 0, wound = 0;
    function brake() {
      motor.level.setTargetAtTime(0, ctx.currentTime, .08);
      teeth.level.setTargetAtTime(0, ctx.currentTime, .04);
      left = 0;
    }
    function update(state: HoistState, distance: number, previous: HoistState['mode'] | undefined) {
      const t = ctx.currentTime;
      const near = .32 + .68 * unit((distance - trigger) / (entry - trigger)) ** 1.6;
      if (!winding(state.mode)) {
        // A tyre can latch the deck during the top hold, with the winch already idle.
        if (left > 0 || (previous === 'closed' && state.mode === 'secured')) {
          brake();
          if (state.mode === 'reopened') clang(189, .95 * near, .23);
          else clang(state.mode === 'secured' ? 253 : 166, .86 * near, .16);
        }
        return;
      }
      if (previous === state.mode && left === state.left) return;
      const lowering = state.mode === 'lowering';
      const dt = previous === state.mode ? left - state.left : 0;
      const travel = slack - chainRun(span, state.angle).travel;
      // The faster downstroke pays out up to 3.76 m/s at the sheave.
      const speed = dt > 0 ? unit(Math.abs(travel - wound) / dt / 3.8) : 0;
      shaft.frequency.setTargetAtTime((lowering ? 44 : 54) + 48 * speed, t, .10);
      motor.level.setTargetAtTime(near * (.07 + .12 * speed), t, .08);
      teeth.level.setTargetAtTime(near * (.06 + .16 * speed), t, .04);
      const link = Math.floor(travel / chainPitch);
      // Both directions follow actual link travel. Skip missed links after a slow frame.
      if (lowering && previous === 'closed') clang(232, .58 * near, .11);
      else if (!lowering && previous === 'flat') clang(208, .52, .11);
      else if (dt > 0 && link !== Math.floor(wound / chainPitch))
        clang(link % 2 ? 534 : 618, near * (.26 + .13 * speed), .053);
      left = state.left;
      wound = travel;
    }
    function stop() {
      left = 0;
      for (const level of [motor.level, teeth.level, knock.level, ...steel.map(part => part.level)]) {
        level.cancelScheduledValues(ctx.currentTime);
        level.setTargetAtTime(0, ctx.currentTime, .008);
      }
    }
    function strike() {
      brake();
      clang(139, 1.08, .32);
    }
    return { update, stop, strike };
  }
  let winch: ReturnType<typeof makeWinch> | undefined;
  let previous: HoistState['mode'] | undefined;
  return {
    hoist(state?: HoistState, distance = 0) {
      if (!state || state.mode === 'flat' || distance > NEON_BRIDGE.end) {
        if (previous && previous !== 'flat') winch?.stop();
        previous = state?.mode === 'flat' ? 'flat' : undefined;
        return;
      }
      if (winding(state.mode) || state.mode === 'closed') winch ??= makeWinch();
      winch?.update(state, distance, previous);
      previous = state.mode;
    },
    strikeSteel() { (winch ??= makeWinch()).strike(); },
    click,
    swoosh,
    ctx,
    master,
    limiter,
    ride,
    cut,
    engine,
    opponent,
    opponents,
    pipe,
    caseRing,
    intake,
    overrun,
    gearbox,
    wind,
    hiss,
    rain,
    gravel,
    stones,
    skid,
    spray,
    splash,
    impact,
    scrape,
  };
}

// Use the audio clock for short bursts, even when a render frame takes longer.
function burst(param: AudioParam, time: number, peak: number, decay: number) {
  param.cancelScheduledValues(time);
  param.setTargetAtTime(peak, time, 0.002);
  param.setTargetAtTime(0, time + 0.009, decay);
}

export class Sfx {
  private graph?: ReturnType<typeof makeGraph>;
  private enabled = false;
  private moving = false;
  private submerged = false;
  private surface: SurfaceKind = 'PACKED';
  private loaded = false;
  private gear = 1;
  private last = -1;
  private lastRelease = -1;
  private sleep?: ReturnType<typeof setTimeout>;

  private sleepAfter(ms: number) {
    clearTimeout(this.sleep);
    this.sleep = setTimeout(() => {
      const ctx = this.graph?.ctx;
      if (!this.moving && ctx?.state === 'running') void ctx.suspend().catch(() => {});
    }, ms);
  }

  private wake(ctx: AudioContext) {
    clearTimeout(this.sleep);
    if (ctx.state !== 'running') void ctx.resume().catch(() => {});
  }

  setEnabled(enabled: boolean) {
    if (enabled && !this.graph && typeof AudioContext !== 'undefined') {
      let ctx: AudioContext | undefined;
      try {
        ctx = new AudioContext({ latencyHint: 'interactive' });
        this.graph = makeGraph(ctx);
      } catch {
        // Gameplay remains available on devices with unavailable or blocked audio.
        void ctx?.close().catch(() => {});
        return;
      }
    }
    const g = this.graph;
    if (!g) return;
    const ctx = g.ctx;
    if (enabled) {
      this.wake(ctx);
      // The countdown lasts three seconds. Re-enabling from the settings page
      // should not keep a silent mixer awake indefinitely.
      if (!this.moving) this.sleepAfter(5000);
    }
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    g.master.gain.setTargetAtTime(enabled ? 0.63 : 0, ctx.currentTime, 0.008);
    if (!enabled) {
      g.hoist();
      g.ride.gain.setTargetAtTime(0, ctx.currentTime, 0.008);
      this.moving = false;
      this.sleepAfter(150);
    }
  }

  cue(kind: 'tap' | 'swoosh' | 'warning') {
    const g = this.graph;
    if (!this.enabled || !g || !this.moving) return;
    const t = g.ctx.currentTime;
    if (kind === 'tap') return burst(g.click.level, t, 0.32, 0.013);
    const warning = kind === 'warning';
    g.swoosh.hz.cancelScheduledValues(t);
    g.swoosh.hz.setValueAtTime(warning ? 480 : 1850, t);
    g.swoosh.hz.exponentialRampToValueAtTime(warning ? 2300 : 270, t + 0.28);
    burst(g.swoosh.level, t, 0.74, warning ? 0.19 : 0.085);
  }

  land(vault: boolean) {
    const g = this.graph;
    if (!this.enabled || !g || !this.moving) return;
    const t = g.ctx.currentTime;
    burst(g.impact.level, t, vault ? 1.55 : 0.85, 0.062);
    burst(g.gearbox.level, t + 0.035, vault ? 0.36 : 0.2, 0.018);
  }

  hoist(state: HoistState | undefined, distance: number) {
    if (this.enabled && this.moving) this.graph?.hoist(state, distance);
  }

  hit(strength: number, fall: boolean, steel = false) {
    const g = this.graph;
    if (!this.enabled || !g || !this.moving) return;
    const t = g.ctx.currentTime;
    const volume = fall ? 1 : 0.18 + unit(strength) * 0.45;
    if (steel) g.strikeSteel();
    burst(g.impact.level, t, volume * 2.8, fall ? 0.095 : 0.046);
    burst(g.scrape.level, t, volume * 0.78, fall ? 0.34 : 0.066);
    if (fall) {
      // The first strike is followed by the frame hitting the gravel.
      g.impact.level.setTargetAtTime(1.9, t + 0.23, 0.004);
      g.impact.level.setTargetAtTime(0, t + 0.25, 0.07);
    }
  }

  update(
    running: boolean,
    speed: number,
    rpm: number,
    throttle: boolean,
    wet: boolean,
    rear: boolean,
    gear = 1,
    slip = 0,
    brake = false,
    rainIntensity = LIGHT_RAIN,
    pack: Pack | null = null,
    pace = 1,
    surface: SurfaceKind = 'PACKED',
  ) {
    const g = this.graph;
    if (!this.enabled || !g) return;
    const t = g.ctx.currentTime;
    const loaded = throttle && !brake && !rear;
    const set = (param: AudioParam, target: number, decay = 0.065) => param.setTargetAtTime(target, t, decay);
    if (running !== this.moving) {
      this.moving = running;
      set(g.ride.gain, running ? 1 : 0, running ? 0.04 : 0.012);
      if (!running) {
        g.hoist();
        for (const voice of g.opponents) set(voice.gain, 0, 0.015);
        this.sleepAfter(5000);
        return;
      }
      this.wake(g.ctx);
      for (let i = pack?.riders.length ?? 0; i < g.opponents.length; i++) set(g.opponents[i].gain, 0, 0.008);
      this.last = this.lastRelease = -1;
      this.loaded = loaded;
      this.gear = gear;
      this.submerged = wet;
      // A paused shift or splash should not be replayed after the next start.
      for (const param of [
        g.cut.gain,
        g.splash.level,
        g.overrun.level,
        g.gearbox.level,
        g.impact.level,
        g.scrape.level,
      ]) {
        param.cancelScheduledValues(t);
        param.setValueAtTime(param === g.cut.gain ? 1 : 0, t);
      }
    }
    if (!running) return;
    const changed = gear !== this.gear || loaded !== this.loaded || wet !== this.submerged || surface !== this.surface;
    if (!changed && t - this.last < 1 / 50) return;
    this.last = t;
    const v = unit(speed / 92),
      rev = unit(rpm),
      load = Number(loaded);
    const rolling = Math.sqrt(v),
      sliding = unit(speed / 22) * Math.max(unit(slip), rear ? 0.6 : 0);

    if (gear !== this.gear && speed > 6) {
      const up = gear > this.gear;
      g.cut.gain.cancelScheduledValues(t);
      set(g.cut.gain, up ? 0.16 : 0.48, 0.006);
      g.cut.gain.setTargetAtTime(1, t + (up ? 0.07 : 0.03), 0.019);
      burst(g.gearbox.level, t, up ? 0.35 : 0.27, 0.016);
    }
    if (!loaded && this.loaded && rev > 0.36 && speed > 10 && t - this.lastRelease > 0.25) {
      burst(g.overrun.level, t, 0.72 * rev, 0.088);
      this.lastRelease = t;
    }

    if (pack) {
      const player = pack.session.bike;
      const sin = Math.sin(player.yaw),
        cos = Math.cos(player.yaw);
      pack.riders.forEach(({ bike, finishTime, fall }, index) => {
        const voice = (g.opponents[index] ??= g.opponent());
        const dx = bike.x - player.x,
          dz = bike.z - player.z;
        const distance = Math.hypot(dx, dz);
        const near = fall.active || finishTime !== null ? 0 : unit(1 - distance / 36) ** 2;
        const radial = (player.vT - bike.vT) * Math.sign(-(dx * sin + dz * cos));
        if (voice.pan) set(voice.pan, (dx * cos - dz * sin) / Math.max(1.2, distance), 0.046);
        set(voice.gain, near * (0.067 + 0.054 * bike.throttle), 0.055);
        set(voice.filter, 270 + 660 * near + 240 * bike.throttle);
        set(voice.hz, (9 + 65 * unit(bike.rpm)) * (0.94 + 0.055 * index + radial / 340) * pace, 0.043);
      });
    }
    const wobble = (0.72 - v * 0.45) * (Math.sin(t * 33) + Math.sin(t * 52) * 0.53);
    set(g.engine.frequency, (7 + 72 * rev + wobble) * pace, gear !== this.gear ? 0.018 : 0.034);
    set(g.pipe.hz, 230 + 535 * rev + 480 * load, 0.036);
    set(g.pipe.level, 0.29 + 0.08 * rev + 0.19 * load, 0.045);
    set(g.caseRing.hz, 610 + 690 * rev);
    set(g.caseRing.level, 0.08 + 0.14 * rev);
    set(g.intake.hz, 380 + 870 * rev);
    set(g.intake.level, 0.022 + load * (0.072 + 0.135 * rev), 0.036);

    // Airflow follows road speed even with no rain. In a squall there is
    // additional wind noise and a denser, lower note to the drops on the lid.
    const rain = unit(rainIntensity);
    const squall = Math.max(0, (rain - LIGHT_RAIN) / (1 - LIGHT_RAIN));
    set(g.wind.hz, 120 + 295 * v - 36 * squall);
    set(g.wind.level, 0.017 + 0.23 * v * v + squall * 0.065);
    set(g.hiss.level, (0.025 + 0.031 * v) * (0.4 + 1.5 * rain));
    set(g.rain.hz, (2650 - 540 * squall) * pace);
    set(g.rain.level, (0.15 + 0.12 * v) * Math.sqrt(rain / LIGHT_RAIN), 0.12);
    // Reuse the stone impacts for bright, dense scree and the broadband spray
    // for a much lower, continuous swish as the tyres plough through dry sand.
    const scree = !wet && surface === 'SCREE';
    const sand = !wet && surface === 'SAND';
    const rattle = scree ? 0.95 : sand ? 0.06 : 0.38;
    set(g.stones.playbackRate, (0.6 + 0.85 * v) * (scree ? 1.35 : 1), 0.024);
    set(g.gravel.hz, scree ? 1550 + 850 * v : 1150, 0.024);
    set(g.gravel.level, wet ? 0 : rolling * (rattle + (brake ? 0.16 : 0) + 0.14 * sliding), 0.024);
    set(g.skid.hz, (wet ? 430 : 650) + 925 * v + 55 * Math.sin(t * 34));
    set(g.skid.level, sliding * (wet ? 0.117 : 0.246) + (brake ? 0.065 * v : 0), 0.024);
    if (wet && !this.submerged && speed > 3) burst(g.splash.level, t, 0.54 * rolling, 0.091);
    set(g.spray.hz, sand ? 510 + 460 * v : 1270 + 1870 * v, 0.027);
    set(g.spray.level, rolling * (wet ? 0.159 : sand ? 0.24 + 0.12 * sliding : 0), sand ? 0.024 : 0.052);
    this.submerged = wet;
    this.surface = surface;
    this.gear = gear;
    this.loaded = loaded;
  }

  beep(go: boolean) {
    const g = this.graph;
    if (!this.enabled || !g) return;
    if (!this.moving) {
      this.wake(g.ctx);
      this.sleepAfter(5000);
    }
    const ctx = g.ctx,
      t = ctx.currentTime,
      end = t + (go ? 0.2 : 0.095);
    const pulse = ctx.createOscillator(),
      envelope = ctx.createGain();
    pulse.frequency.value = go ? 1020 : 680;
    envelope.gain.setValueAtTime(0, t);
    envelope.gain.linearRampToValueAtTime(0.13, t + 0.005);
    envelope.gain.exponentialRampToValueAtTime(0.0001, end);
    pulse.connect(envelope).connect(g.limiter);
    pulse.onended = () => {
      pulse.disconnect();
      envelope.disconnect();
    };
    pulse.start(t);
    pulse.stop(end);
  }

  dispose() {
    clearTimeout(this.sleep);
    this.enabled = this.moving = false;
    void this.graph?.ctx.close().catch(() => {});
    this.graph = undefined;
  }
}
