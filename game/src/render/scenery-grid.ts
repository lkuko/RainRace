import * as T from 'three';

// A hairpin can put a kilometre of road into one Z strip. Batch in square
// tiles instead and pack the signed X and Z indices into one integer.
const LENGTH = 100;
const LIMIT = 282; // exp² fog at the near edge of a retired cell is >99% opaque.
export const cell = ({ x, z }: T.Vector3) => (Math.floor(x / LENGTH) << 16) | (Math.floor(z / LENGTH) & 0xffff);

export function indexedGeometry(positions: number[], indices: number[], data: { rgb?: number[]; rgba?: number[]; uv?: number[] }) {
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  if (data.rgb) geo.setAttribute('color', new T.Float32BufferAttribute(data.rgb, 3));
  if (data.rgba) geo.setAttribute('color', new T.Float32BufferAttribute(data.rgba, 4));
  if (data.uv) geo.setAttribute('uv', new T.Float32BufferAttribute(data.uv, 2));
  return geo.setIndex(indices);
}

export class SceneryGrid {
  private readonly sections = new Map<number, T.Group>();

  constructor(private readonly scene: T.Scene) {
    // Both the main camera and the reflected camera enter this hook, immediately
    // before Three traverses the scene. No state from one pass is used in another.
    const previous = scene.onBeforeRender;
    const eye = new T.Vector3();
    scene.onBeforeRender = (...args) => {
      previous.apply(scene, args);
      eye.setFromMatrixPosition(args[2].matrixWorld);
      for (const [index, group] of this.sections) {
        const x = (index >> 16) + 0.5, z = ((index << 16) >> 16) + 0.5;
        const dx = Math.max(0, Math.abs(eye.x - x * LENGTH) - LENGTH / 2);
        const dz = Math.max(0, Math.abs(eye.z - z * LENGTH) - LENGTH / 2);
        group.visible = dx * dx + dz * dz < LIMIT * LIMIT;
      }
    };
  }

  add(index: number, mesh: T.Mesh) {
    let section = this.sections.get(index);
    if (!section) {
      section = new T.Group();
      section.name = 'Coast ' + index;
      this.sections.set(index, section);
      this.scene.add(section);
    }
    section.add(mesh);
  }
}

export function batch(geometry: T.BufferGeometry, material: T.Material) {
  const groups = new Map<number, { matrices: number[]; colours: number[] }>();
  const tmp = new T.Object3D();
  function push(index: number, matrix: T.Matrix4, colour: T.Color) {
    let g = groups.get(index);
    if (!g) {
      g = { matrices: [], colours: [] };
      groups.set(index, g);
    }
    matrix.toArray(g.matrices, g.matrices.length);
    colour.toArray(g.colours, g.colours.length);
  }
  return {
    push,
    place(p: T.Vector3, x: number, y: number, z: number, angle: number, colour: T.Color) {
      tmp.position.copy(p);
      tmp.scale.set(x, y, z);
      tmp.rotation.set(0, angle, 0);
      tmp.updateMatrix();
      push(cell(p), tmp.matrix, colour);
    },
    add(grid: SceneryGrid) {
      for (const [index, { matrices, colours }] of groups) {
        const mesh = new T.InstancedMesh(geometry, material, matrices.length / 16);
        mesh.instanceMatrix.array.set(matrices);
        mesh.instanceColor = new T.InstancedBufferAttribute(new Float32Array(colours), 3);
        mesh.computeBoundingSphere();
        grid.add(index, mesh);
      }
      groups.clear();
    },
  };
}
