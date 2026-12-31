import { PAINTS } from '../data/paint';

export const MAX_AI = 4;
export const DEFAULT_AI = 3;

export function storedCount(value: string | null) {
  return value !== null && /^\d$/.test(value) && Number(value) <= MAX_AI ? Number(value) : DEFAULT_AI;
}

// Reserve the player's colour, even when previewing a livery on the grid.
// These numbers are also used by the jersey meshes and timing board.
export function gridColors(player: string) {
  const alternatives = PAINTS.filter(({ color }) => color !== player);
  const colors = new Map<number, string>([[1, player]]);
  for (const [number, preferred] of [
    [12, 'coral'],
    [27, 'ice'],
    [46, 'mint'],
    [88, 'orange'],
  ] as const) {
    const match = alternatives.find((p) => p.id === preferred) ?? alternatives.find((p) => p.id === 'violet')!;
    colors.set(number, match.color);
  }
  return colors;
}
