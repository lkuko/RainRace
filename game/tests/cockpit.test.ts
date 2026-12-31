import * as T from 'three';
import { expect, it, vi } from 'vitest';
import { Cockpit } from '../src/render/cockpit';

it('swaps the helmet-view fittings while retaining the live, unobstructed dashboard', () => {
  const noop = () => {};
  const labels: string[] = [];
  const pen = {
    createLinearGradient: () => ({ addColorStop: noop }), fillRect: noop, save: noop, restore: noop, transform: noop,
    fillText: (value: string) => labels.push(value),
  };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => pen }) });
  try {
    const cockpit = new Cockpit();
    const readings = {
      gear: 3, speed: 73, rpm: .6, steer: .2, roll: .3, drive: 0, dive: 0, brake: 0, slide: 0, contact: 0,
      time: 1, wet: false, calm: false, action: new T.Vector3(),
    };
    const screens: T.Mesh[] = [], displays = new Set<T.Mesh>();
    const renderer = {
      clearDepth: noop,
      render(scene: T.Scene, camera: T.PerspectiveCamera) {
        scene.updateMatrixWorld();
        camera.updateMatrixWorld();
        const parts: T.Mesh[] = [];
        scene.traverseVisible(o => { if (o instanceof T.Mesh) parts.push(o); });
        const glass = parts.filter(m => m.material instanceof T.MeshPhongMaterial && m.material.transparent);
        expect(glass).toHaveLength(1);
        screens.push(glass[0]);
        const display = parts.find(m => m.material instanceof T.MeshBasicMaterial && m.material.map instanceof T.CanvasTexture)!;
        displays.add(display);
        const centre = display.getWorldPosition(new T.Vector3());
        expect(Math.abs(centre.clone().project(camera).y)).toBeLessThan(1);
        const ray = new T.Raycaster(camera.position, centre.sub(camera.position).normalize());
        expect(ray.intersectObjects(parts, false)[0].object).toBe(display);
      },
    } as unknown as T.WebGLRenderer;
    cockpit.draw(renderer, 16 / 9, readings);
    cockpit.setMotorcycle('v6');
    cockpit.draw(renderer, 16 / 9, readings);
    cockpit.draw(renderer, 16 / 9, { ...readings, brake: 1 });
    cockpit.setMotorcycle('classic');
    cockpit.draw(renderer, 16 / 9, readings);
    cockpit.setMotorcycle('v6');
    cockpit.draw(renderer, 16 / 9, readings);
    expect(screens[1]).not.toBe(screens[0]);
    expect(screens[3]).toBe(screens[0]);
    expect(screens[4]).toBe(screens[1]);
    expect(displays.size).toBe(1);
    expect(labels.filter(s => ['RR', 'V6', 'BRK'].includes(s))).toEqual(['RR', 'V6', 'BRK', 'RR', 'V6']);
  } finally {
    vi.unstubAllGlobals();
  }
});
