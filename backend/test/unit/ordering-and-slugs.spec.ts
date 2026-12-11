import { describe, expect, it } from 'vitest';
import { slugify, uniqueSlug } from '../../src/common/utils/slug.util.js';
import { positionBetween } from '../../src/modules/documents/documents.service.js';

describe('positionBetween', () => {
  it('places items relative to neighbours', () => {
    expect(positionBetween(null, null)).toBe(1);
    expect(positionBetween(null, 5)).toBe(4);
    expect(positionBetween(5, null)).toBe(6);
    expect(positionBetween(1, 2)).toBe(1.5);
  });

  it('signals that the siblings must be renumbered when the gap is exhausted', () => {
    let next = 2;
    let result: number | null = 1;
    for (let i = 0; i < 100 && result !== null; i++) {
      result = positionBetween(1, next);
      if (result !== null) next = result;
    }
    expect(result).toBeNull();
  });
});

describe('slugs', () => {
  it('transliterates Ukrainian titles', () => {
    expect(slugify('Щоденник: план роботи')).toBe('shchodennyk-plan-roboty');
  });

  it('removes accents and punctuation', () => {
    expect(slugify('  Café — Crème Brûlée!! ')).toBe('cafe-creme-brulee');
  });

  it('falls back and adds a random suffix', () => {
    expect(uniqueSlug('🙂🙂')).toMatch(/^page-[0-9a-f]{6}$/);
    expect(uniqueSlug('Release notes')).toMatch(/^release-notes-[0-9a-f]{6}$/);
  });
});
