import { neonRoute } from '../world/neon';
import { COAST, SECTORS, type TrackDef } from './tracks';
import { survey } from './survey';
import { PINE as forest } from '../world/pine';

const PINE: TrackDef = {
  ...COAST,
  id: 'PINE',
  name: '松岭林道',
  blurb: '发卡弯 · 林门捷径',
  seed: 923,
  zones: [{ s: 0, len: 1866, kind: 'LOAM' }],
  points: survey([
    [0, 90, 12],
    [forest.hairpin, 90, 16],
    [forest.hairpinEnd, -90, 20],
    [forest.turnIn, -90, 17],
    [forest.turnOut, 90, 14],
    [810, 90, 8],
    [1015, 90, 15],
    [1190, -45, 22],
    [forest.blindStart, 90, 28],
    [forest.crest, 123, 42],
    [1550, 52, 31],
    [forest.blindEnd, 82, 30],
    [1710, 107, 32],
    [1770, 90, 33],
    [1800, 90, 33],
  ], true),
};
const QUARRY: TrackDef = {
  ...COAST,
  id: 'QUARRY',
  name: '赤岩矿谷',
  blurb: '落石捷径 · 尘雾弯',
  seed: 726,
  // The fallen blocks sit obliquely against the banks, clear of the restart line.
  features: [
    // Dry, full-width crests. Both wheels follow the grade at low speed,
    // while a fast approach carries the bike over the downslope.
    { type: 'table', s: 25 + 51, h: 1, up: 6, top: 3, down: 12 },
    { type: 'table', s: 25 + 1091, h: 1.2, up: 8, top: 6, down: 14 },
    { type: 'rock', s: 25 + 164, d: 2.93, h: 1.94, len: 3.36, width: 1.21, tilt: -0.61 },
    { type: 'rock', s: 25 + 354, d: -3.57, h: 1.42, len: 2.64, width: 0.97, tilt: 0.31 },
    { type: 'dip', s: 25 + 286, h: 0.32, len: 16 },
    { type: 'rock', s: 25 + 624, d: 3.16, h: 1.74, len: 3.1, width: 1.14, tilt: 0.39 },
    { type: 'dip', s: 25 + 842, h: 0.34, len: 17 },
    { type: 'rock', s: 25 + 1208, d: 3.02, h: 1.53, len: 2.8, width: 1.09, tilt: -0.86 },
    { type: 'dip', s: 25 + 1380, h: 0.33, len: 16 },
    { type: 'rock', s: 25 + 1604, d: -3.72, h: 1.67, len: 2.6, width: 1.1, tilt: 0.72 },
  ],
  zones: [
    { s: 0, len: 1866, kind: 'LOOSE' },
    // The three washouts cross the usable road and turn the same sections into
    // visibly sandy, slower ground in both tyre and surface sampling.
    { s: 25 + 286, len: 16, kind: 'SAND' },
    { s: 25 + 842, len: 17, kind: 'SAND' },
    { s: 25 + 1380, len: 16, kind: 'SAND' },
  ],
  points: survey([
    [0, 90, 29],
    [155, 90, 29],
    [215, 90, 27],
    [315, 72, 21],
    [380, 53, 17],
    [450, 11, 14],
    [510, -29, 13],
    [575, -74, 17],
    [665, -77, 21],
    [695, -65, 21],
    [790, 64, 21],
    [830, 64, 21],
    [915, 90, 12],
    [1080, 90, 10],
    [1180, 90, 13],
    [1235, 66, 16],
    [1305, 3, 22],
    [1390, -39, 26],
    [1410, -39, 26],
    [1510, 90, 20],
    [1670, 90, 13],
    [1800, 90, 10],
  ], true),
};

function split(names: string[], bends: [number, number, string][]) {
  return SECTORS.map(({ start, end }, i) => ({
    start,
    end,
    name: names[i],
    bend: { start: bends[i][0], end: bends[i][1], name: bends[i][2] },
  }));
}
export const CLASSIC_ROUTES = [
  { def: COAST, sectors: SECTORS, material: COAST.blurb },
  {
    def: PINE,
    sectors: split(
      ['杉林发卡弯', '双门溪谷', '雾岭盲弯'],
      [
        [forest.hairpin, forest.hairpinEnd, '发卡弯'],
        [forest.entry, forest.exit, '溪谷回头弯'],
        [forest.blindStart, forest.blindEnd, '坡顶盲弯'],
      ],
    ),
    material: PINE.blurb,
  },
  {
    def: QUARRY,
    sectors: split(
      ['旧矿口', '乱石沟', '赤壁弯'],
      [
        [215, 385, '矿口长弯'],
        [660, 820, '冲沟回头弯'],
        [1185, 1510, '尘雾连弯'],
      ],
    ),
    material: QUARRY.blurb,
  },
];
export const ROUTES = [...CLASSIC_ROUTES, neonRoute];
export function getRoute(id?: string | null) {
  return ROUTES.find((r) => r.def.id === id) ?? ROUTES[0];
}
