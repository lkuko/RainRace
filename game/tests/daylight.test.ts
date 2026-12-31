import { expect, it } from 'vitest';
import { Color, Group, LOD, Mesh, MeshBasicMaterial, Scene, SRGBColorSpace, Texture } from 'three';
import { climate } from '../src/race/climate';
import { daylight } from '../src/race/daylight';
import { Pack } from '../src/race/pack';
import { Session } from '../src/race/session';
import { atmosphere } from '../src/render/weather';
import { applyLighting } from '../src/render/lighting';
import { roadMesh } from '../src/render/ground';

it('keeps fixed times stable and cycles from sunset through night to daylight by road metre', () => {
  for (const mode of ['day', 'dusk', 'night'] as const) expect(daylight(mode, 0)).toEqual(daylight(mode, 1050));
  expect(daylight('cycle', 0).dusk).toBeGreaterThan(0.5);
  expect(daylight('cycle', -10)).toEqual(daylight('cycle', 0));
  expect(daylight('cycle', 400).dusk).toBeGreaterThan(0.9);
  expect(daylight('cycle', 1050)).toEqual(daylight('night', 0));
  expect(daylight('cycle', 1560)).toEqual(daylight('dusk', 0));
  expect(daylight('cycle', 1800)).toEqual(daylight('day', 0));
  let previous = daylight('cycle', 0),
    maxStep = 0;
  for (let m = 1; m <= 1850; m++) {
    const { dusk, night } = daylight('cycle', m);
    if (night < 0 || dusk < 0 || night + dusk > 1) throw Error('Invalid sky weights at ' + m);
    maxStep = Math.max(maxStep, Math.abs(night - previous.night), Math.abs(dusk - previous.dusk));
    previous = { dusk, night };
  }
  expect(maxStep).toBeLessThan(0.007);
});

it('changes sky, water, fog and foliage together and restores daytime colours without tinting signs', () => {
  const scene = new Scene();
  const texture = new Texture();
  const weather = atmosphere(scene, texture);
  const river = new MeshBasicMaterial({ map: texture, color: 0x519cd2 });
  const marker = new MeshBasicMaterial({ map: texture });
  const signs = new LOD();
  signs.addLevel(new Group().add(new Mesh(undefined, marker)), 0);
  scene.add(new Mesh(undefined, river), signs);
  const base = river.color.clone();
  const inspect = (mode: 'day' | 'dusk' | 'night') => {
    const lighting = daylight(mode, 0);
    weather.update(2, 0.7, 0, false, false, false, climate('storm', 0), false, false, lighting);
    expect(weather.sea.material.uniforms.night.value).toBe(lighting.night);
    expect(weather.sea.material.uniforms.dusk.value).toBe(lighting.dusk);
    const { x, y, z } = weather.fogColor;
    expect(scene.fog!.color.equals(new Color().setRGB(x, y, z, SRGBColorSpace))).toBe(true);
    expect(marker.color.getHex()).toBe(0xffffff);
    return { brightness: weather.fogColor.length(), density: weather.fogDensity, water: river.color.r };
  };
  const day = inspect('day'),
    dusk = inspect('dusk'),
    night = inspect('night');
  expect(night.brightness).toBeLessThan(day.brightness);
  expect(night.density).toBeGreaterThan(day.density);
  expect(night.water).toBeLessThan(dusk.water);
  expect(inspect('night')).toEqual(night);
  expect(inspect('day')).toEqual(day);
  expect(river.color.equals(base)).toBe(true);
});

it('aligns both headlight passes with the bike and restores unlit daylight after a course reset', () => {
  const scene = new Scene();
  const session = new Session('QUARRY');
  const { course, bike } = session;
  const road = roadMesh(course, new Texture(), new Texture());
  scene.add(road);
  const {
    lamp,
    material: { uniforms },
  } = road;
  applyLighting(road, bike, daylight('day', 0));
  expect(lamp.intensity).toBe(0);
  applyLighting(road, bike, daylight('dusk', 0));
  const low = lamp.intensity;
  expect(low).toBeGreaterThan(0);
  const origin = lamp.position.clone();
  const axis = uniforms.lampAxis.value.clone();
  bike.steer = 0.75;
  applyLighting(road, bike, daylight('night', 0));
  // Right is relative to the bike, including an east-facing start.
  const across = (a: typeof axis) => a.x * Math.cos(bike.yaw) - a.z * Math.sin(bike.yaw);
  expect(across(uniforms.lampAxis.value)).toBeGreaterThan(across(axis) + .05);
  expect(lamp.intensity).toBeGreaterThan(low);
  expect(lamp.parent).toBe(scene);
  for (const m of [85, 215, 565, 810, 1330]) {
    bike.place(course.startS + m, 0, 22);
    applyLighting(road, bike, daylight('night', m));
    expect(lamp.position.distanceTo(origin)).toBeGreaterThan(75);
    expect(uniforms.lampPosition.value).toEqual(lamp.position);
    const direction = lamp.target.position.clone().sub(lamp.position).normalize();
    expect(direction.distanceTo(uniforms.lampAxis.value)).toBeLessThan(1e-12);
    expect(direction.x * -Math.sin(bike.yaw) - direction.z * Math.cos(bike.yaw)).toBeGreaterThan(0.97);
    expect(Math.abs(direction.y)).toBeLessThan(0.25);
  }
  session.reset();
  applyLighting(road, bike, daylight('night', 0));
  expect(lamp.position).toEqual(origin);
  applyLighting(road, bike, daylight('day', 0));
  expect(lamp.intensity).toBe(0);
  expect(uniforms.night.value + uniforms.dusk.value).toBe(0);
  expect(scene.children.filter((child) => child === lamp)).toHaveLength(1);
});

it('lights the ground from nearby riders only and clears their beams in solo and daytime runs', () => {
  const s = new Session('QUARRY');
  s.reset('race');
  const pack = new Pack(s);
  const road = roadMesh(s.course, new Texture(), new Texture());
  const { rivalCount, rivalOrigins, rivalAxes } = road.material.uniforms;
  const night = daylight('night', 0);
  applyLighting(road, s.bike, night, pack);
  expect(rivalCount.value).toBe(3);
  expect(rivalOrigins.value[0].distanceTo(rivalOrigins.value[1])).toBeGreaterThan(3);
  expect(rivalAxes.value[2].length()).toBeCloseTo(1);
  pack.riders[0].finishTime = 75;
  pack.riders[1].distance = 100;
  applyLighting(road, s.bike, night, pack);
  expect(rivalCount.value).toBe(1);
  expect(rivalOrigins.value[0]).toEqual(rivalOrigins.value[2]);
  applyLighting(road, s.bike, night);
  expect(rivalCount.value).toBe(0);
  applyLighting(road, s.bike, daylight('day', 0), pack);
  expect(rivalCount.value).toBe(0);
});

it('casts four rival beams, dims a crashed bike and handles changing the field size', () => {
  const s = new Session();
  s.reset('race');
  const pack = new Pack(s, 4);
  const road = roadMesh(s.course, new Texture(), new Texture());
  const { rivalCount, lampStrength } = road.material.uniforms;
  const night = daylight('night', 0);
  applyLighting(road, s.bike, night, pack);
  expect(rivalCount.value).toBe(4);
  const intensity = road.lamp.intensity;
  pack.riders[3].fall.begin('contact', 1, 16);
  applyLighting(road, s.bike, night, pack, true);
  expect(lampStrength.value).toBeLessThan(0.3);
  expect(road.lamp.intensity).toBeLessThan(intensity * 0.3);
  expect(rivalCount.value).toBe(3);
  applyLighting(road, s.bike, night, new Pack(s, 0));
  expect(rivalCount.value).toBe(0);
  expect(lampStrength.value).toBe(1);
});
