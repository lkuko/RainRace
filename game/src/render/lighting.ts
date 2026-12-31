import * as T from 'three';
import { clamp } from '../core/math';
import type { Daylight } from '../race/daylight';
import type { Pack } from '../race/pack';
import type { Bike } from '../sim/bike';
import type { roadMesh } from './ground';

// Lambert materials (including the steel rails, posts and rock faces) receive
// a real spot light. The custom gravel shader uses the same origin and axis.
export function createHeadlamp() {
  const lamp = new T.SpotLight(0xffedce, 0, 65, 0.54, 0.78, 1.25);
  lamp.name = 'Headlamp';
  return lamp;
}

export function applyLighting(
  road: ReturnType<typeof roadMesh>,
  bike: Bike,
  light: Daylight,
  pack: Pack | null = null,
  fallen = false,
) {
  const { lamp, material } = road;
  const { dusk, night, lampAxis, rivalCount, rivalOrigins, rivalAxes } = material.uniforms;
  dusk.value = light.dusk;
  night.value = light.night;
  const power = light.night + light.dusk * 0.31;
  material.uniforms.lampStrength.value = fallen ? 0.14 : 1;
  lamp.intensity = 140 * power * material.uniforms.lampStrength.value;
  rivalCount.value = 0;
  if (!power) return;
  // Keep the lamp in the scene for the mirror pass, which hides the road.
  if (road.parent && lamp.parent !== road.parent) road.parent.add(lamp, lamp.target);
  aim(bike, lamp.position, lampAxis.value);
  lamp.target.position.copy(lamp.position).addScaledVector(lampAxis.value, 25);
  // Nearby competitors light the ground in the same pass, without extra
  // spotlights on the rest of the scene or additional mirror passes.
  if (pack) {
    for (const rider of pack.riders) {
      if (rider.fall.active || rider.finishTime !== null || Math.abs(rider.distance - pack.session.distance) > 85)
        continue;
      const i = rivalCount.value++;
      aim(rider.bike, rivalOrigins.value[i], rivalAxes.value[i]);
    }
  }
}

function aim(bike: Bike, origin: T.Vector3, axis: T.Vector3) {
  const { course, proj, yaw, pitch, roll, steer } = bike;
  const sin = Math.sin(yaw),
    cos = Math.cos(yaw);
  const lean = 0.37 * Math.sin(roll);
  origin.set(bike.x - 0.64 * sin + lean * cos, bike.y + 0.44, bike.z - 0.64 * cos - lean * sin);
  // A small steering angle sweeps light into the bend. Reference the road
  // grade over the next few metres to keep the beam stable over gravel.
  const grade = (course.surface(proj.s + 11, proj.d) - course.surface(proj.s - 1, proj.d)) / 12;
  const rise = grade + 0.22 * clamp(pitch - grade, -0.08, 0.08) - 0.031;
  const heading = yaw - 0.085 * steer;
  axis.set(-Math.sin(heading), rise, -Math.cos(heading)).normalize();
}
