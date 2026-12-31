import { expect, it } from 'vitest';
import { BufferGeometry, FogExp2, Mesh, Points, Scene, ShaderMaterial, Texture } from 'three';
import { atmosphere } from '../src/render/weather';
import { climate, type WeatherMode } from '../src/race/climate';
import type { TrackId } from '../src/data/tracks';

function setup(route?: TrackId, rainExposure?: () => number) {
  const scene = new Scene();
  const { rain, update } = atmosphere(scene, new Texture(), route, rainExposure);
  const spray = rain.getObjectByName('Tyre spray') as Points<BufferGeometry, ShaderMaterial>;
  const visor = rain.getObjectByName('Visor') as Points<BufferGeometry, ShaderMaterial>;
  return { rain, update, spray, visor, fog: scene.fog as FogExp2 };
}

it.each(['NEON', 'QUARRY', 'PINE', 'COAST'] as const)('limits bare vision only in exposed weather on %s', route => {
  const weather = atmosphere(new Scene(), new Texture(), route);
  const mask = weather.rain.getObjectByName('Peripheral vision') as Mesh<BufferGeometry, ShaderMaterial>;
  for (const chase of [true, false]) for (const calm of [true, false]) {
    function run(helmet: boolean, mode: WeatherMode, dust = 0, daze = 0) {
      const limited = weather.update(3, .9, 0, false, calm, calm, climate(mode, 0), chase,
        route !== 'COAST', undefined, helmet, dust, 0, daze);
      return { density: weather.fogDensity, limited, visible: mask.visible };
    }
    const covered = run(true, 'storm');
    expect(covered.visible || covered.limited).toBe(false);
    const exposed = run(false, 'storm');
    expect(exposed.density - covered.density).toBeGreaterThan(.008);
    expect(exposed.visible && exposed.limited).toBe(true);
    expect(run(false, 'light')).toEqual(run(true, 'light'));
    expect(run(false, 'clearing')).toEqual(run(true, 'clearing'));
    if (route === 'QUARRY') {
      const clear = run(true, 'clearing', .85);
      const dust = run(false, 'clearing', .85);
      expect(dust.density).toBeGreaterThan(clear.density);
      expect(dust.limited && dust.visible).toBe(true);
      expect(run(false, 'light', .85).visible).toBe(false);
    }
    expect(run(false, 'clearing', 0, 1)).toMatchObject({ visible: true, limited: false });
    expect(run(true, 'clearing').visible).toBe(false);
  }
});

it('gives a brief impact on water entry and clears residual water on stopping', () => {
  const { update, spray, visor } = setup();
  update(0, 0, 0, false);
  expect(visor.visible || spray.visible).toBe(false);
  update(1, 0.8, 0, false);
  expect(visor.visible).toBe(true);
  expect(spray.visible).toBe(false);
  update(1.05, 0.8, 0, true);
  expect(spray.visible).toBe(true);
  expect(spray.material.uniforms.impact.value).toBeGreaterThan(0.5);
  update(2, 0.8, 0, true);
  expect(spray.material.uniforms.impact.value).toBeLessThan(0.02);
  expect(spray.visible).toBe(true);
  update(2.5, 0.8, 0, false);
  expect(spray.visible).toBe(false);
  expect(visor.material.uniforms.extra.value).toBeGreaterThan(0);
  update(3, 0, 0, true);
  expect(visor.visible || spray.visible).toBe(false);
  expect(visor.material.uniforms.extra.value).toBe(0);
});

it('attenuates the falling rain under a roof without clearing tyre spray or visor beads', () => {
  let exposure = 1;
  const { rain, update, spray, visor } = setup('NEON', () => exposure);
  const sample = () => {
    update(3, .8, 0, true, false, false, climate('storm', 0));
    return rain.material.uniforms.density.value;
  };
  const outside = sample();
  expect(outside).toBeGreaterThan(0);
  const water = () => [spray, visor].map(effect => effect.visible && effect.material.uniforms.amount.value);
  const amounts = water();
  for (const amount of amounts) expect(amount).toBeGreaterThan(0);
  for (exposure of [.5, .08, .08, 0, 1]) {
    expect(sample()).toBeCloseTo(outside * exposure);
    expect(water()).toEqual(amounts);
  }
});

it('keeps the visor clear and the fog steady in either reduced-effects mode', () => {
  const { update, rain, spray, visor, fog } = setup();
  update(1, 0.9, 0.4, true);
  const fullRain = rain.geometry.drawRange.count;
  const fullSpray = spray.geometry.drawRange.count;
  expect(Math.abs(fog.density - 0.008)).toBeLessThan(0.0005);
  for (const calm of [true, false]) {
    update(calm ? 2 : 3, 0.9, 0.4, true, calm, !calm);
    expect(visor.visible).toBe(false);
    expect(fog.density).toBe(0.008);
    expect(rain.geometry.drawRange.count).toBeLessThan(fullRain);
    expect(spray.geometry.drawRange.count).toBeLessThan(fullSpray);
    expect(spray.material.uniforms.impact.value).toBe(0);
  }
  update(4, 0.9, 0, false);
  expect(visor.visible).toBe(true);
  expect(rain.geometry.drawRange.count).toBe(fullRain);
});
