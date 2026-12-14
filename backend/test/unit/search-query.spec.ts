import { describe, expect, it } from 'vitest';
import { buildTsQuery, parseHeadline } from '../../src/modules/search-sync/search-query.js';

describe('buildTsQuery', () => {
  it('joins terms with AND and makes the last one a prefix match', () => {
    expect(buildTsQuery('Release notes')).toBe('release & notes:*');
  });

  it('keeps unicode letters and drops tsquery operators', () => {
    expect(buildTsQuery("план' & | ! (роботи):*")).toBe('план & роботи:*');
  });

  it('returns null for input without searchable terms', () => {
    expect(buildTsQuery('  &&| !!  ')).toBeNull();
  });

  it('does not turn a too short last term into a prefix match', () => {
    expect(buildTsQuery('release no')).toBe('release & no');
    expect(buildTsQuery('п')).toBe('п');
    expect(buildTsQuery('пла')).toBe('пла:*');
  });

  it('limits the number of terms', () => {
    expect(buildTsQuery('a b c d e f g h i j')?.split(' & ')).toHaveLength(8);
  });
});

describe('parseHeadline', () => {
  it('splits highlighted fragments without trusting HTML', () => {
    expect(parseHeadline('the [[hl]]quick[[/hl]] <b>fox</b> [[hl]]jumps[[/hl]]')).toEqual([
      { text: 'the ', highlight: false },
      { text: 'quick', highlight: true },
      { text: ' <b>fox</b> ', highlight: false },
      { text: 'jumps', highlight: true },
    ]);
  });

  it('handles an unterminated marker', () => {
    expect(parseHeadline('a [[hl]]b')).toEqual([
      { text: 'a ', highlight: false },
      { text: 'b', highlight: true },
    ]);
  });
});
