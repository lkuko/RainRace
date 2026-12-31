import * as T from 'three';
import { rng } from '../core/math';
import { centiseconds } from '../race/records';
import type { Session } from '../race/session';
import { clock } from '../ui';
import { NEON } from '../world/neon';
import type { Flares } from './neon-city';

export type Arena = { stands: T.Mesh; towers: T.Mesh; stations: T.Mesh };

// One repeating texture per surface. The crowd is painted once, including
// dark silhouettes between the lights, so it needs no per-spectator draws.
function painted(w: number, h: number, paint: (ctx: CanvasRenderingContext2D) => void) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  paint(canvas.getContext('2d')!);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  map.wrapS = T.RepeatWrapping;
  return map;
}

function crowd(ctx: CanvasRenderingContext2D) {
  const random = rng(448);
  const lights = ['#a0ddff', '#ff4084', '#b488ff', '#4efaff', '#fff6cd'];
  ctx.fillStyle = '#131634';
  ctx.fillRect(0, 0, 1024, 256);
  for (let row = 0; row < 10; row++) {
    const y = 13 + row * 26;
    for (let i = 0; i < 64; i++) {
      const x = 8 + i * 16 + random.range(-3, 3), h = y + random.range(-6, 6);
      const light = lights[Math.floor(random.next() * lights.length)];
      ctx.fillStyle = random.next() < .65 ? '#22244a' : '#3e4276';
      ctx.fillRect(x-7, h+4, 14, 17);
      ctx.fillStyle = '#090c25';
      ctx.fillRect(x-4, h-6, 8, 11);
      if (random.next() < .58) {
        ctx.strokeStyle = light;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(x-5, h+9);
        ctx.lineTo(x+random.range(-12, 6), h-random.range(1, 12));
        ctx.stroke();
      }
      if (random.next() < .18) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(x, h, 4, 4);
      }
    }
  }
}

function ribbon(ctx: CanvasRenderingContext2D) {
  const fill = ctx.createLinearGradient(0, 0, 1024, 0);
  fill.addColorStop(0, '#151541');
  fill.addColorStop(.42, '#08719e');
  fill.addColorStop(.77, '#9e286a');
  fill.addColorStop(1, '#151541');
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, 1024, 80);
  ctx.font = 'italic 900 46px Arial, sans-serif';
  ctx.fillStyle = '#d5e3ff';
  ctx.fillText('RAINRACE', 42, 56, 262);
  ctx.fillText('NEON HUB   04', 536, 56, 348);
  ctx.transform(1, 0, -.38, 1, 23, 0);
  for (const start of [337, 934]) {
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = ['#41f9ff', '#ffffff', '#ff549b'][i];
      ctx.fillRect(start+i*24, 19, 15, 42);
    }
  }
}

// Both stands share one strip for each type of surface. Rows slope with
// the Blender tiers. Reverse the UVs across the track so text reads forwards.
function strips(name: string, map: T.Texture | null, repeat: number, rows: number[][]) {
  const xyz: number[] = [], uv: number[] = [], indices: number[] = [];
  for (const s of [-1, 1]) {
    for (const [near, low, far, high] of rows) {
      const i = xyz.length/3;
      for (const x of [-72, 90]) {
        xyz.push(x, low, near*s, x, high, far*s);
        const u = x*s < 0 ? repeat : 0;
        uv.push(u, 0, u, 1);
      }
      indices.push(i, i+1, i+2, i+1, i+3, i+2);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(xyz, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  const mesh = new T.Mesh(geo, new T.MeshBasicMaterial({ map, side: T.DoubleSide }));
  mesh.name = name;
  return mesh;
}

function marquee(ctx: CanvasRenderingContext2D) {
  const gradient = ctx.createLinearGradient(0, 0, 1024, 0);
  gradient.addColorStop(0, '#055796');
  gradient.addColorStop(.32, '#0f153a');
  gradient.addColorStop(.6, '#171339');
  gradient.addColorStop(1, '#aa164f');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 1024, 192);
  ctx.save();
  ctx.transform(1, 0, -.24, 1, 23, 0);
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = ['#2deaff', '#ffffff', '#ff3d91'][i];
    ctx.fillRect(45+i*40, 36, 29, 120);
  }
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 135px Arial, sans-serif';
  ctx.fillText('RAINRACE', 504, 104, 606);
  ctx.fillStyle = '#ffce52';
  ctx.fillText('04', 916, 104, 141);
  ctx.restore();
  ctx.fillStyle = '#05092732';
  for (let y = 0; y < 192; y += 4) ctx.fillRect(0, y, 1024, 1);
}

function timingPanel(ctx: CanvasRenderingContext2D, text = 'NEON HUB') {
  ctx.fillStyle = '#080d25';
  ctx.fillRect(0, 0, 512, 108);
  ctx.fillStyle = '#ffdb67';
  ctx.font = 'bold 91px Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 58, 462);
}

// Show tenths on approach, and the official hundredths at the line.
export function homeTime(session: Session) {
  if (session.endM !== NEON.total || session.distance <= NEON.total - 165) return undefined;
  const digits = clock(centiseconds(session.time));
  return session.finished ? digits : digits.slice(0, -1);
}

export function addArena(scene: T.Scene, arena: Arena, flares: Flares, session: Session) {
  scene.add(arena.stands, arena.stations, arena.towers);
  const ad = painted(1024, 80, ribbon);
  scene.add(strips('Spectators', painted(1024, 256, crowd), 6, [
    [8.29, 3.64, 13.95, 7.22], [14.34, 8.28, 22.06, 12.7],
  ]), strips('Circuit LED', ad, 7, [[7.77, .26, 7.93, 2.44]]));
  const screen = new T.Mesh(new T.PlaneGeometry(17.6, 3.3), new T.MeshBasicMaterial({ map: painted(1024, 192, marquee) }));
  screen.name = 'Race display';
  screen.position.set(33.93, 8.31, 0);
  screen.rotation.y = -Math.PI / 2;
  const map = painted(512, 108, timingPanel);
  const timer = new T.Mesh(new T.PlaneGeometry(8.8, 1.86), new T.MeshBasicMaterial({ map }));
  timer.name = 'Home clock';
  timer.position.set(-.95, 8.66, 0);
  timer.rotation.y = -Math.PI / 2;
  scene.add(screen, timer);
  for (const s of [-1, 1]) {
    for (let j = 0; j < 9; j++) {
      const x = -63 + j*18, h = 13.37 - 1.3*Math.sin(Math.PI*j/8);
      for (const dx of [-4.4, 4.4]) flares.add(new T.Vector3(x+dx, h, 7.7*s), 0xbbddff, 7.4);
    }
    flares.add(new T.Vector3(32.76, 9.3, s*10.2), s < 0 ? 0x44ddff : 0xff5396, 6.2);
  }
  const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)');
  let displayed: string | undefined;
  return () => {
    if (ad) ad.offset.x = calm && calm.matches ? 0 : session.bike.environmentTime * .064;
    // The race clock includes penalties and freezes with a pause or result.
    // Leave the masthead in place at launch and during other practice sectors.
    const reading = homeTime(session);
    if (displayed === reading) return;
    displayed = reading;
    if (map) {
      timingPanel(map.image.getContext('2d')!, reading);
      map.needsUpdate = true;
    }
  };
}
