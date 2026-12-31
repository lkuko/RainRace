import * as T from 'three';
import { expect, it } from 'vitest';
import { PAINTS } from '../src/data/paint';
import { gridColors } from '../src/race/grid';
import { Chase, solidRider } from '../src/render/chase';

function uniformsFor(mesh: T.Mesh<T.BufferGeometry, T.MeshPhongMaterial>) {
  const shader = { ...T.ShaderLib.phong, uniforms: {} } as Parameters<typeof mesh.material.onBeforeCompile>[0];
  mesh.material.onBeforeCompile(shader, {} as T.WebGLRenderer);
  return shader.uniforms;
}

it('repaints the same bike across resets without altering the brake light or the other riders', () => {
  const scene = new T.Scene();
  const chase = new Chase(scene);
  const player = scene.getObjectByName('Chase rider')!.children[0] as T.Mesh<T.BufferGeometry, T.MeshPhongMaterial>;
  const uniforms = uniformsFor(player);
  const other = solidRider(PAINTS[1].color, 12);
  const initial = player.geometry;
  expect(uniforms.paintColor.value.getHex()).toBe(0xffd217);
  expect(new Set(PAINTS.map((p) => p.id)).size).toBe(6);
  expect(new Set(PAINTS.map((p) => p.color)).size).toBe(6);
  for (const { color } of PAINTS) {
    chase.setPaint(color);
    chase.setLighting(0, 1);
    chase.reset();
    expect(uniforms.paintColor.value.getHexString()).toBe(color.slice(1));
    expect(uniforms.stopLight.value).toBe(0);
    expect(uniforms.night.value).toBe(1);
    expect(player.geometry).toBe(initial);
    expect(other.uniforms.paintColor.value.getHexString()).toBe(PAINTS[1].color.slice(1));
    expect(other.uniforms.night.value).toBe(0);
  }
  chase.setLighting(0, 0);
  expect(uniforms.night.value).toBe(0);
});

// Read the reflective strips as seen from behind the rider. A strip hidden
// inside the armour would have the correct colour in the buffer but fail here.
it.each([
  [1, '1111110', '1'],
  [12, '1', '1101101'],
  [27, '1101101', '1110000'],
  [46, '0110011', '1011111'],
] as const)('exposes both digits on the back of rider %i', (number, left, right) => {
  const { mesh } = solidRider(PAINTS[1].color, number);
  const mask = mesh.geometry.getAttribute('finishMask');
  const ray = new T.Raycaster();
  function reflective(x: number, y: number) {
    ray.set(new T.Vector3(x, 1.282 + y + 0.435, 1.199 - 0.435 * y), new T.Vector3(0, -0.435, -1).normalize());
    const face = ray.intersectObject(mesh)[0].face!;
    return mask.getY(face.a);
  }
  const read = (x: number) => {
    if (reflective(x + 0.008, 0.034)) return '1';
    return [
      reflective(x, 0.068),
      reflective(x + 0.037, 0.034),
      reflective(x + 0.037, -0.034),
      reflective(x, -0.068),
      reflective(x - 0.037, -0.034),
      reflective(x - 0.037, 0.034),
      reflective(x, 0),
    ].join('');
  };
  expect(read(-0.056)).toBe(left);
  expect(read(0.056)).toBe(right);
  mesh.geometry.dispose();
  mesh.material.dispose();
});

it('reserves the player colour and keeps all five race markers distinct', () => {
  for (const { color } of PAINTS) {
    const colors = gridColors(color);
    expect(colors.get(1)).toBe(color);
    expect([...colors.keys()]).toEqual([1, 12, 27, 46, 88]);
    expect(new Set(colors.values()).size).toBe(5);
  }
});
