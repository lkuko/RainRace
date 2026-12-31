import * as T from 'three';
import { expect, it } from 'vitest';
import { FallState, RISE_TAPS, STEP } from '../src/race/fall';
import { Session } from '../src/race/session';
import { wipeOffset } from '../src/remount-fx';
import { inkBurst } from '../src/render/ink-burst';
import { Chase } from '../src/render/chase';
import { capture, POSE_N } from '../src/sim/pose';

function startFlip(fall: FallState, side = 1) {
  fall.begin('edge',side,22);
  for (let n = 0; n < RISE_TAPS; n++) fall.tapRise();
}

it('prints behind the rider only during the trick, with a second beat at seat contact', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(60, 16/9, .12, 850);
  const burst = inkBurst(scene), focus = new T.Vector3(0,0,-3.35);
  const layer = scene.getObjectByName('Vault ink') as T.Mesh<T.PlaneGeometry,T.ShaderMaterial>;
  const u = layer.material.uniforms;
  const fall = new FallState();
  fall.begin('loss', -1, 18);
  while (fall.rise < .64) fall.tick();
  burst.draw(camera, focus, fall, false);
  expect(layer.visible).toBe(false);
  fall.reset();
  startFlip(fall);
  while (fall.rise < .64) fall.tick();
  burst.draw(camera, focus, fall, false);
  expect(layer.visible).toBe(true);
  expect(layer.material.depthWrite).toBe(false);
  expect(u.strength.value).toBeCloseTo(1);
  expect(u.sweep.value).toBe(1);
  expect(u.depth.value).toBeGreaterThan(focus.clone().project(camera).z);
  expect(u.depth.value).toBeLessThan(1);
  expect(u.hit.value).toBe(0);
  while (fall.rise < .87) fall.tick();
  burst.draw(camera, focus, fall, false);
  expect(u.hit.value).toBe(1);
  burst.draw(camera, focus, fall, true);
  expect(u.strength.value).toBeGreaterThan(0);
  expect(u.hit.value).toBe(0);
  burst.hide();
  expect(layer.visible).toBe(false);
});

it('wipes across the respawn cut, with no ink left over after the reveal', () => {
  const fall = new FallState();
  startFlip(fall);
  let before = 0;
  let last = -1;
  for (;;) {
    const done=fall.tick();
    const offset=wipeOffset(fall,Infinity,false);
    if (offset!==null) {
      before+=STEP/fall.timeScale;
      expect(offset).toBeGreaterThanOrEqual(last);
      expect(fall.rise).toBeGreaterThan(.92);
      last=offset;
    }
    expect(wipeOffset(fall,Infinity,true)).toBeNull();
    if (done) break;
  }
  expect(before).toBeGreaterThan(.07);
  expect(last).toBeCloseTo(0);
  fall.reset();
  expect(wipeOffset(fall,0,false)).toBeCloseTo(0);
  expect(wipeOffset(fall,.1,false)).toBeGreaterThan(0);
  expect(wipeOffset(fall,.1,true)).toBeNull();
  expect(wipeOffset(fall,.32,false)).toBeNull();
  expect(wipeOffset(fall,Infinity,false)).toBeNull();
});

it.each([-1,1])('frames the apex in a low side view on edge %i and releases the trail on reset', side=>{
  const session = new Session('PINE');
  const {bike,course,fall}=session;
  bike.place(course.startS+106,side*course.hw,22);
  const pose=new Float32Array(POSE_N);
  capture(bike,pose);
  const scene=new T.Scene(),chase=new Chase(scene);
  const camera=new T.PerspectiveCamera(60,16/9,.12,850);
  startFlip(fall,-side);
  while (fall.rise < .64) fall.tick();
  chase.follow(camera,pose,session,STEP,false);
  camera.updateMatrixWorld();
  const arc=scene.getObjectByName('Boot sweep') as T.Mesh;
  expect(arc.visible).toBe(true);
  const mesh=scene.getObjectByName('Chase rider')!.children[0] as T.Mesh;
  mesh.updateMatrixWorld();
  const wheel=new T.Vector3(0,0,.74).applyMatrix4(mesh.matrixWorld).project(camera);
  const end=arc.geometry.attributes.position.count/2-1;
  arc.updateMatrixWorld();
  const boot=new T.Vector3().fromBufferAttribute(arc.geometry.attributes.position,end).applyMatrix4(arc.matrixWorld).project(camera);
  expect((boot.y-wheel.y)/2).toBeGreaterThan(.66);
  expect(Math.max(Math.abs(boot.y),Math.abs(wheel.y))).toBeLessThan(.92);
  expect(camera.position.y-mesh.position.y).toBeLessThan(1.2);
  chase.follow(camera,pose,session,STEP,true);
  expect(arc.visible).toBe(false);
  chase.follow(camera,pose,session,STEP,false);
  chase.reset();
  expect(arc.visible).toBe(false);
});
