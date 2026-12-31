import { Group, InstancedMesh, Matrix4, type Mesh, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { addHoist } from '../src/render/neon-hoist';
import { NEON_BRIDGE } from '../src/world/neon-bridge';
import { chainPitch, chainRun, crownHeight } from '../src/world/neon-chain';

const { span, halfWidth, maxAngle } = NEON_BRIDGE;

it('hauls both shackles with the rigid leaf, reeving each link over the sheave into the winch', () => {
  const pivot = new Group();
  const lift = addHoist(pivot, span, halfWidth);
  const chains = pivot.getObjectByName('Hauling chains') as InstancedMesh;
  const wheels = pivot.getObjectByName('Crown sheaves') as InstancedMesh;
  const first = chains.count;
  const transform = (mesh: InstancedMesh, i: number) => {
    const matrix = new Matrix4();
    mesh.getMatrixAt(i, matrix);
    return matrix;
  };
  const rest = chainRun(span, 0);
  let past = rest.travel;
  for (const angle of [0, .1, .35, .7, maxAngle]) {
    lift(angle);
    const run = chainRun(span, angle);
    expect(run.travel).toBeLessThanOrEqual(past);
    past = run.travel;
    const pulled = rest.travel - run.travel;
    expect(Math.abs(first/2-chains.count/2-pulled/chainPitch)).toBeLessThan(1);
    const rotation = new Vector3(0, 1, 0).transformDirection(transform(wheels, 0));
    expect(rotation.z).toBeCloseTo(Math.sin(pulled/run.radius), 6);
    for (const side of [0, 1]) {
      const pin = new Vector3((side ? 1 : -1)*(halfWidth+.62), 1, .95-span)
        .applyAxisAngle(new Vector3(1, 0, 0), angle);
      const hub = new Vector3().setFromMatrixPosition(transform(wheels, side));
      expect(hub.y).toBeCloseTo(crownHeight(span));
      let last = pin, previous = new Vector3();
      for (let i = side; i < chains.count; i += 2) {
        const matrix = transform(chains, i), p = new Vector3().setFromMatrixPosition(matrix);
        const normal = new Vector3(0, 0, 1).transformDirection(matrix);
        expect(p.distanceTo(last)).toBeCloseTo(i < 2 ? 0 : chainPitch, 2);
        expect(normal.dot(previous)).toBeCloseTo(0);
        expect(p.distanceTo(hub)).toBeGreaterThanOrEqual(run.radius - .00001);
        expect(Math.abs(p.x)).toBeGreaterThan(halfWidth);
        previous = normal;
        last = p;
      }
      expect(last.z).toBeCloseTo(run.radius);
      expect(last.y).toBeGreaterThanOrEqual(2.08);
      expect(last.y).toBeLessThanOrEqual(2.08 + chainPitch);
    }
  }
  expect(chains.count).toBeLessThan(first);
  lift(0);
  expect(chains.count).toBe(first);
  const frame = pivot.getObjectByName('Hoist towers') as Mesh;
  const vertices = frame.geometry.getAttribute('position');
  let clearance = Infinity;
  for (let i = 0; i < vertices.count; i++) clearance = Math.min(clearance, Math.abs(vertices.getX(i)));
  expect(clearance).toBeGreaterThan(halfWidth);
});
