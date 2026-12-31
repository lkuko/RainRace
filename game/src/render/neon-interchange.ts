import { DoubleSide, Mesh, MeshBasicMaterial } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import interchangeUrl from './interchange.glb?url';
import arenaUrl from './arena.glb?url';
import wavesUrl from './waves.glb?url';
import homeUrl from './home.glb?url';
import { addNeon, neonBuilder, type Home, type Interchange, type Waves } from './neon';
import type { Arena } from './neon-arena';

// Authored in metres against the same road samples as the physics model.
// Each mesh is one draw, with the neon and shaded steel baked into COLOR_0.
async function parts(bytes: ArrayBuffer) {
  const { scene } = await new GLTFLoader().parseAsync(bytes, '');
  const material = new MeshBasicMaterial({ vertexColors: true, side: DoubleSide });
  function part(name: string) {
    const mesh = scene.children.find(o => o.userData.name === name);
    if (!(mesh instanceof Mesh) || !mesh.geometry.hasAttribute('color')) {
      throw Error('Missing vertex-coloured mesh ' + name);
    }
    mesh.name = name;
    mesh.material = material;
    return mesh;
  }
  return part;
}

export async function parseInterchange(bytes: ArrayBuffer): Promise<Interchange> {
  const part = await parts(bytes);
  const portals = part('L3 portals'), viaduct = part('L3 viaduct'), hydraulics = part('L3 hydraulics');
  return { portals, viaduct, hydraulics, spire: part('Nexus spire') };
}

export async function parseArena(bytes: ArrayBuffer): Promise<Arena> {
  const part = await parts(bytes);
  return { stands: part('Grid arena'), towers: part('Sprint towers'), stations: part('Apex stations') };
}

export async function parseWaves(bytes: ArrayBuffer): Promise<Waves> {
  const part = await parts(bytes);
  return {
    canopy: part('Wave canopy'), viaduct: part('Wave viaduct'),
    beacon: part('Tidal beacon'), gallery: part('Loop gallery'),
  };
}

export async function parseHome(bytes: ArrayBuffer): Promise<Home> {
  const part = await parts(bytes);
  return {
    terrace: part('Hairpin terrace'), frames: part('Return frames'),
    tower: part('Aurora tower'), viaduct: part('Home viaduct'),
  };
}

async function optional<T>(url: string, parse: (bytes: ArrayBuffer) => Promise<T>) {
  try {
    const response = await fetch(url);
    if (!response.ok) throw Error('Model HTTP ' + response.status);
    return await parse(await response.arrayBuffer());
  } catch (error) {
    console.warn('Using procedural scenery for ' + parse.name, error);
    return undefined;
  }
}

export async function loadNeon() {
  // Each district can fall back independently without losing road markings.
  const [interchange, arena, waves, home] = await Promise.all([
    optional(interchangeUrl, parseInterchange), optional(arenaUrl, parseArena),
    optional(wavesUrl, parseWaves), optional(homeUrl, parseHome),
  ]);
  return interchange || arena || waves || home ? neonBuilder(interchange, arena, waves, home) : addNeon;
}
