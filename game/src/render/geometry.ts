import * as T from 'three';

/** Set a solid vertex colour without changing indices, normals or UVs. */
export function paint(geometry: T.BufferGeometry, hex: number) {
  const { r, g, b } = new T.Color(hex);
  const colors = new T.Float32BufferAttribute(geometry.attributes.position.count * 3, 3);
  for (let i = 0; i < colors.count; i++) colors.setXYZ(i, r, g, b);
  return geometry.setAttribute('color', colors);
}
