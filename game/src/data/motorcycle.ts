export type Motorcycle = 'classic' | 'v6';

export function storedMotorcycle(value: string | null): Motorcycle {
  return value === 'v6' ? 'v6' : 'classic';
}
