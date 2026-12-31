import { Color, DirectionalLight, Scene, SRGBColorSpace, Texture } from 'three';
import { expect, it } from 'vitest';
import { climate, LIGHT_RAIN } from '../src/race/climate';
import { atmosphere } from '../src/render/weather';

it('suppresses dry dust in canyon rain and restores it when the sky clears', () => {
  const { rain, update } = atmosphere(new Scene(), new Texture(), 'QUARRY');
  const dust = rain.getObjectByName('Quarry dust')!;
  for (const mode of ['light', 'clearing', 'storm'] as const) {
    update(2, .8, 0, false, false, false, climate(mode, 155), true, true, undefined, true, .9);
    expect(dust.visible).toBe(mode === 'clearing');
  }
});

it('provides stable presets and the same weather at each practice start as a full run', () => {
  for (const mode of ['light', 'storm', 'clearing'] as const) {
    expect(climate(mode, 0)).toEqual(climate(mode, 1488));
  }
  expect(climate('dynamic', 0)).toEqual({ rain: LIGHT_RAIN, clear: 0 });
  expect(climate('dynamic', 170)).toEqual(climate('storm', 170));
  expect(climate('dynamic', 400)).toEqual(climate('clearing', 400));
  expect(climate('dynamic', 1050)).toEqual(climate('storm', 1050));
  expect(climate('dynamic', 1800)).toEqual(climate('clearing', 1800));
});

it('changes weather gradually throughout the course and holds both endpoints outside the timed section', () => {
  let previous = climate('dynamic', -30);
  let largest = 0;
  for (let m = -30; m <= 1850; m++) {
    const here = climate('dynamic', m);
    largest = Math.max(largest, Math.abs(here.rain - previous.rain), Math.abs(here.clear - previous.clear));
    if (here.rain < 0 || here.rain > 1 || here.clear < 0 || here.clear > 1) throw Error('Invalid weather at ' + m);
    previous = here;
  }
  expect(largest).toBeLessThan(0.009);
  expect(climate('dynamic', -30)).toEqual(climate('dynamic', 0));
  expect(climate('dynamic', 1850)).toEqual(climate('dynamic', 1800));
});

it('changes fog, rainfall and light together, keeps road colours in sync, and retains spray after rain', () => {
  const scene = new Scene();
  const weather = atmosphere(scene, new Texture());
  const sun = scene.children.find((n) => n instanceof DirectionalLight) as DirectionalLight;
  const inspect = (mode: 'light' | 'storm' | 'clearing') => {
    weather.update(1, 0.8, 0, false, false, false, climate(mode, 0));
    const { rain, fogDensity, fogColor } = weather;
    const c = new Color().setRGB(fogColor.x, fogColor.y, fogColor.z, SRGBColorSpace);
    expect(scene.fog!.color.equals(c)).toBe(true);
    return { rain: rain.geometry.drawRange.count, fogDensity, light: sun.intensity };
  };
  const light = inspect('light'),
    storm = inspect('storm'),
    clear = inspect('clearing');
  expect(storm.light).toBeLessThan(light.light);
  expect(storm.rain).toBeGreaterThan(light.rain);
  expect(storm.fogDensity).toBeGreaterThan(light.fogDensity);
  expect(clear.rain).toBe(0);
  expect(clear.fogDensity).toBeLessThan(light.fogDensity);
  expect(clear.light).toBeGreaterThan(light.light);
  expect(weather.rain.getObjectByName('Visor')!.visible).toBe(false);
  weather.update(2, 0.8, 0, true, false, false, climate('clearing', 0));
  expect(weather.rain.getObjectByName('Tyre spray')!.visible).toBe(true);
});

it('keeps helmet splashes out of chase view and the ocean out of inland routes', () => {
  const weather = atmosphere(new Scene(), new Texture());
  weather.update(1, 0.75, 0, true, false, false, climate('storm', 0), true, true);
  expect(weather.sea.visible).toBe(false);
  expect(weather.rain.geometry.drawRange.count).toBeGreaterThan(0);
  expect(weather.rain.getObjectByName('Tyre spray')!.visible).toBe(false);
  expect(weather.rain.getObjectByName('Visor')!.visible).toBe(false);
  weather.update(2, 0.75, 0, true);
  expect(weather.sea.visible).toBe(true);
  expect(weather.rain.getObjectByName('Tyre spray')!.visible).toBe(true);
  expect(weather.rain.getObjectByName('Visor')!.visible).toBe(true);
});
