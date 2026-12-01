import { describe, expect, it } from 'vitest';
import { findStarSearchMatches } from './starSearch';

describe('findStarSearchMatches', () => {
  it('prioritizes display names, then original names, then numeric IDs', () => {
    const stars = [
      { id: '42', name: 'Outer Rim', displayName: 'Outer Rim' },
      { id: '9', name: 'Nova Prime', displayName: 'Other System' },
      { id: '10', name: 'Old Nova', displayName: 'Campaign Nova' },
    ];

    expect(findStarSearchMatches(stars, 'nova').map((star) => star.id)).toEqual([
      '10',
      '9',
    ]);
    expect(findStarSearchMatches(stars, '42').map((star) => star.id)).toEqual([
      '42',
    ]);
  });

  it('matches case-insensitively and limits the number of suggestions', () => {
    const stars = [
      { id: '1', name: 'Vega', displayName: 'Vega' },
      { id: '2', name: 'Vega Prime', displayName: 'Vega Prime' },
      { id: '3', name: 'Alpha Vega', displayName: 'Alpha Vega' },
    ];

    expect(findStarSearchMatches(stars, 'VEGA', 2).map((star) => star.id)).toEqual([
      '1',
      '2',
    ]);
    expect(findStarSearchMatches(stars, '   ')).toEqual([]);
  });
});
