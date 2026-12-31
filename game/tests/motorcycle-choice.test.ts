import { expect, it } from 'vitest';
import { storedMotorcycle } from '../src/data/motorcycle';

it('restores a saved motorcycle and keeps old or invalid saves on the classic bike', () => {
  expect(storedMotorcycle('v6')).toBe('v6');
  for (const value of ['classic', null, '', 'V6', 'mint', 'unknown']) {
    expect(storedMotorcycle(value)).toBe('classic');
  }
});
